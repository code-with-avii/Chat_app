import "server-only";
import { createHash, randomBytes } from "node:crypto";
import mongoose from "mongoose";
import type { CountryCode } from "libphonenumber-js";
import { connectToDatabase } from "@/lib/db";
import { sendInviteEmail } from "@/lib/email";
import { createHttpRateLimiter } from "@/lib/http-rate-limit";
import { logger } from "@/lib/logger";
import { Invite, type IInvite } from "@/server/models/Invite";
import { getOrCreateDirect } from "@/server/services/conversation.service";
import {
  joinUsersToRoom,
  publishToUsers,
  serializeConversationPayload,
} from "@/server/realtime/publisher";
import {
  emailValueSchema,
  normalizePhoneToE164,
} from "@/server/schemas/invite.schemas";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// Per-recipient rate limit across all inviters: max 3 invites per 24 hours
const recipientInviteLimiter = createHttpRateLimiter(
  "relay:http:invites:recipient",
  [{ limit: 3, windowMs: 86_400_000 }]
);

export class InviteError extends Error {
  constructor(
    public readonly code:
      | "INVALID_INPUT"
      | "SELF_INVITE"
      | "USER_EXISTS"
      | "DUPLICATE_INVITE"
      | "RECIPIENT_RATE_LIMITED"
      | "EMAIL_DELIVERY_FAILED",
    message: string,
    public readonly status: number,
    public readonly extra?: {
      alreadyRegistered?: boolean;
      retryAfterSeconds?: number;
    }
  ) {
    super(message);
    this.name = "InviteError";
  }
}

export function hashInviteToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function sanitizeInviterDisplayName(rawName?: string | null): string {
  if (!rawName) return "Someone";
  const cleaned = rawName
    .replace(/[\r\n<>`"\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return cleaned || "Someone";
}

interface RawUserRecord {
  _id: mongoose.Types.ObjectId | string;
  id?: string;
  name?: string;
  email?: string;
  emailVerified?: boolean;
  phone?: string | null;
  phoneVerified?: boolean;
}

async function findRawUserById(userId: string): Promise<RawUserRecord | null> {
  const db = mongoose.connection.db;
  if (!db) return null;

  const objectId = mongoose.Types.ObjectId.isValid(userId)
    ? new mongoose.Types.ObjectId(userId)
    : null;

  return db.collection<RawUserRecord>("user").findOne({
    $or: [
      ...(objectId ? [{ _id: objectId }] : []),
      { _id: userId as unknown as mongoose.Types.ObjectId },
      { id: userId },
    ],
  });
}

export interface CreateInviteInput {
  inviterId: string;
  inviterEmail?: string | null;
  inviterName?: string | null;
  channel: "email" | "phone";
  value: string;
  defaultCountry?: CountryCode;
  origin: string;
}

export interface CreateInviteResult {
  inviteId: string;
  channel: "email" | "phone";
  value: string;
  inviteLink: string;
  whatsappUrl?: string;
  shareText?: string;
  expiresAt: string;
}

export async function createInvite(
  input: CreateInviteInput
): Promise<CreateInviteResult> {
  await connectToDatabase();
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("Database connection not ready");
  }

  // 1. Validate and normalize target value
  let normalizedValue: string;
  if (input.channel === "email") {
    const parsedEmail = emailValueSchema.safeParse(input.value);
    if (!parsedEmail.success) {
      throw new InviteError(
        "INVALID_INPUT",
        parsedEmail.error.issues[0]?.message || "Please enter a valid email address",
        400
      );
    }
    normalizedValue = parsedEmail.data;
  } else {
    const e164 = normalizePhoneToE164(
      input.value,
      input.defaultCountry ?? "US"
    );
    if (!e164) {
      throw new InviteError(
        "INVALID_INPUT",
        "Please enter a valid mobile number (e.g. +14155552671)",
        400
      );
    }
    normalizedValue = e164;
  }

  // 2. Self-invite check (email & phone)
  const inviterDoc = await findRawUserById(input.inviterId);
  const inviterEmail = (
    inviterDoc?.email ||
    input.inviterEmail ||
    ""
  )
    .trim()
    .toLowerCase();

  if (input.channel === "email" && inviterEmail && inviterEmail === normalizedValue) {
    throw new InviteError("SELF_INVITE", "You cannot invite yourself.", 400);
  }
  if (
    input.channel === "phone" &&
    inviterDoc?.phone &&
    inviterDoc.phone === normalizedValue
  ) {
    throw new InviteError("SELF_INVITE", "You cannot invite yourself.", 400);
  }

  // 3. Existing registered user check
  const existingUser =
    input.channel === "email"
      ? await db
          .collection<RawUserRecord>("user")
          .findOne({ email: normalizedValue })
      : await db
          .collection<RawUserRecord>("user")
          .findOne({ phone: normalizedValue, phoneVerified: true });

  if (existingUser) {
    throw new InviteError(
      "USER_EXISTS",
      "This user already has a Relay account. Start a direct chat instead.",
      409,
      { alreadyRegistered: true }
    );
  }

  // 4. Expire stale pending invites & check duplicate active invite from this inviter
  const now = new Date();
  await Invite.updateMany(
    {
      inviterId: input.inviterId,
      channel: input.channel,
      value: normalizedValue,
      status: "pending",
      expiresAt: { $lte: now },
    },
    { $set: { status: "expired" } }
  ).exec();

  const duplicatePending = await Invite.exists({
    inviterId: input.inviterId,
    channel: input.channel,
    value: normalizedValue,
    status: "pending",
    expiresAt: { $gt: now },
  });

  if (duplicatePending) {
    throw new InviteError(
      "DUPLICATE_INVITE",
      "An active invite has already been sent to this recipient.",
      409
    );
  }

  // 5. Per-recipient rate limit across inviters (3 per 24h)
  const recipientRate = await recipientInviteLimiter.check(
    `${input.channel}:${normalizedValue}`
  );
  if (!recipientRate.allowed) {
    throw new InviteError(
      "RECIPIENT_RATE_LIMITED",
      "This recipient has received too many invites recently. Please try again later.",
      429,
      { retryAfterSeconds: recipientRate.retryAfterSeconds }
    );
  }

  // 6. Generate cryptographic token and store ONLY its SHA-256 hash
  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = hashInviteToken(rawToken);
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);

  const invite = await Invite.create({
    inviterId: input.inviterId,
    channel: input.channel,
    value: normalizedValue,
    tokenHash,
    expiresAt,
    status: "pending",
  });

  // Never include recipient email/phone in URL query parameters
  const cleanOrigin = input.origin.replace(/\/+$/, "");
  const inviteLink = `${cleanOrigin}/login?ref=${rawToken}`;
  const safeInviterName = sanitizeInviterDisplayName(
    inviterDoc?.name || input.inviterName
  );
  const appName = sanitizeInviterDisplayName(process.env.APP_NAME || "Relay") || "Relay";

  if (input.channel === "email") {
    try {
      await sendInviteEmail(normalizedValue, safeInviterName, inviteLink);
    } catch (err) {
      await Invite.deleteOne({ _id: invite._id }).catch(() => undefined);
      logger.warn(
        {
          inviterId: input.inviterId,
          channel: "email",
          error: (err as Error).message,
        },
        "Failed to deliver invite email; rolled back invite record"
      );
      throw new InviteError(
        "EMAIL_DELIVERY_FAILED",
        "Failed to deliver invitation email. Please try again.",
        502
      );
    }

    return {
      inviteId: invite._id.toString(),
      channel: "email",
      value: normalizedValue,
      inviteLink,
      expiresAt: expiresAt.toISOString(),
    };
  }

  // Phone invite: build shareable WhatsApp + copy text
  const waDigits = normalizedValue.replace(/^\+/, "");
  const shareText = `${safeInviterName} invited you to chat on ${appName}. Join here: ${inviteLink}`;
  const whatsappUrl = `https://wa.me/${waDigits}?text=${encodeURIComponent(shareText)}`;

  return {
    inviteId: invite._id.toString(),
    channel: "phone",
    value: normalizedValue,
    inviteLink,
    whatsappUrl,
    shareText,
    expiresAt: expiresAt.toISOString(),
  };
}

export interface AcceptPendingInvitesResult {
  acceptedCount: number;
  conversationIds: string[];
}

/**
 * Idempotently accepts all eligible pending, unexpired invites for a user:
 * - Email invites only when user.emailVerified === true
 * - Phone invites only when user.phoneVerified === true
 * - Explicit inviteToken (from ?ref= link) for verified accounts
 */
export async function acceptPendingInvitesForUser(input: {
  userId: string;
  inviteToken?: string | null;
}): Promise<AcceptPendingInvitesResult> {
  await connectToDatabase();

  const user = await findRawUserById(input.userId);
  if (!user) {
    return { acceptedCount: 0, conversationIds: [] };
  }

  const now = new Date();
  const userEmail = user.email?.trim().toLowerCase();
  const isEmailVerified = user.emailVerified === true;
  const userPhone = user.phone?.trim();
  const isPhoneVerified = user.phoneVerified === true;

  // Expire any stale pending invites matching this user's email/phone
  const expireOr: Array<Record<string, unknown>> = [];
  if (userEmail) {
    expireOr.push({ channel: "email", value: userEmail });
  }
  if (userPhone) {
    expireOr.push({ channel: "phone", value: userPhone });
  }
  if (expireOr.length > 0) {
    await Invite.updateMany(
      {
        status: "pending",
        expiresAt: { $lte: now },
        $or: expireOr,
      },
      { $set: { status: "expired" } }
    ).exec();
  }

  // Gather eligible pending, unexpired invites
  const candidateMap = new Map<string, IInvite>();

  const matchOr: Array<Record<string, unknown>> = [];
  if (isEmailVerified && userEmail) {
    matchOr.push({ channel: "email", value: userEmail });
  }
  if (isPhoneVerified && userPhone) {
    matchOr.push({ channel: "phone", value: userPhone });
  }

  if (matchOr.length > 0) {
    const matched = await Invite.find({
      status: "pending",
      expiresAt: { $gt: now },
      inviterId: { $ne: input.userId },
      $or: matchOr,
    }).exec();

    for (const inv of matched) {
      candidateMap.set(inv._id.toString(), inv);
    }
  }

  // Token-based invite acceptance (e.g. user clicked WhatsApp / share link ?ref=<rawToken>)
  const cleanToken = input.inviteToken?.trim();
  if (cleanToken && /^[a-f0-9]{32,128}$/i.test(cleanToken)) {
    const tokenHash = hashInviteToken(cleanToken);
    const tokenInvite = await Invite.findOne({
      tokenHash,
      status: "pending",
      inviterId: { $ne: input.userId },
    }).exec();

    if (tokenInvite) {
      if (tokenInvite.expiresAt <= now) {
        await Invite.updateOne(
          { _id: tokenInvite._id, status: "pending" },
          { $set: { status: "expired" } }
        ).exec();
      } else if (
        tokenInvite.channel === "email" &&
        isEmailVerified &&
        userEmail === tokenInvite.value
      ) {
        candidateMap.set(tokenInvite._id.toString(), tokenInvite);
      } else if (
        tokenInvite.channel === "phone" &&
        ((isPhoneVerified && userPhone === tokenInvite.value) || isEmailVerified)
      ) {
        candidateMap.set(tokenInvite._id.toString(), tokenInvite);
      }
    }
  }

  const conversationIds: string[] = [];
  let acceptedCount = 0;

  for (const candidate of candidateMap.values()) {
    try {
      // Atomic claim prevents duplicate acceptance on concurrent calls
      const claimed = await Invite.findOneAndUpdate(
        {
          _id: candidate._id,
          status: "pending",
          expiresAt: { $gt: now },
        },
        {
          $set: {
            status: "accepted",
            acceptedByUserId: input.userId,
            acceptedAt: now,
          },
        },
        { returnDocument: "after" }
      ).exec();

      if (!claimed) {
        continue;
      }

      const convResult = await getOrCreateDirect({
        userId: claimed.inviterId,
        otherId: input.userId,
      });

      const convIdStr = convResult._id.toString();
      acceptedCount++;
      conversationIds.push(convIdStr);

      const convRoom = `conv:${convIdStr}`;
      await joinUsersToRoom([claimed.inviterId, input.userId], convRoom);

      const payload = serializeConversationPayload(convResult);
      await publishToUsers(
        [claimed.inviterId, input.userId],
        "conversation:created",
        payload
      );
      await publishToUsers(
        [claimed.inviterId, input.userId],
        "conversation:new",
        payload
      );
    } catch (err) {
      logger.warn(
        {
          inviteId: candidate._id.toString(),
          userId: input.userId,
          error: (err as Error).message,
        },
        "Failed to accept pending invite"
      );
    }
  }

  return { acceptedCount, conversationIds };
}
