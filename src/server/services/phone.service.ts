import "server-only";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import mongoose from "mongoose";
import type { CountryCode } from "libphonenumber-js";
import { connectToDatabase } from "@/lib/db";
import { sendPhoneVerificationEmail } from "@/lib/email";
import { createHttpRateLimiter } from "@/lib/http-rate-limit";
import { logger } from "@/lib/logger";
import { PhoneVerification } from "@/server/models/PhoneVerification";
import { normalizePhoneToE164 } from "@/server/schemas/invite.schemas";
import { acceptPendingInvitesForUser } from "@/server/services/invite.service";

const PHONE_OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PHONE_OTP_ATTEMPTS = 5;

const phoneUserRateLimiter = createHttpRateLimiter("relay:http:phone:user", [
  { limit: 3, windowMs: 60_000 },
  { limit: 10, windowMs: 86_400_000 },
]);

const phoneTargetRateLimiter = createHttpRateLimiter("relay:http:phone:target", [
  { limit: 3, windowMs: 60_000 },
  { limit: 10, windowMs: 86_400_000 },
]);

export class PhoneError extends Error {
  constructor(
    public readonly code:
      | "INVALID_PHONE"
      | "PHONE_IN_USE"
      | "RATE_LIMITED"
      | "OTP_EXPIRED"
      | "OTP_INVALID"
      | "TOO_MANY_ATTEMPTS"
      | "DELIVERY_FAILED",
    message: string,
    public readonly status: number,
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "PhoneError";
  }
}

function hashOtpCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

function maskPhone(e164Phone: string): string {
  if (e164Phone.length <= 4) return "****";
  return `${e164Phone.slice(0, 3)}***${e164Phone.slice(-4)}`;
}

interface RawUserDoc {
  _id: mongoose.Types.ObjectId | string;
  id?: string;
  email?: string;
  phone?: string | null;
  phoneVerified?: boolean;
}

function buildNotCurrentUserFilter(userId: string): Record<string, unknown> {
  const filters: Array<Record<string, unknown>> = [{ id: { $ne: userId } }];
  if (mongoose.Types.ObjectId.isValid(userId)) {
    filters.push({ _id: { $ne: new mongoose.Types.ObjectId(userId) } });
  } else {
    filters.push({ _id: { $ne: userId } });
  }
  return { $and: filters };
}

export async function requestPhoneVerification(input: {
  userId: string;
  userEmail: string;
  phone: string;
  defaultCountry?: CountryCode;
}): Promise<{ phone: string; expiresInSeconds: number }> {
  const normalizedPhone = normalizePhoneToE164(
    input.phone,
    input.defaultCountry ?? "US"
  );
  if (!normalizedPhone) {
    throw new PhoneError(
      "INVALID_PHONE",
      "Please enter a valid mobile number (e.g. +14155552671).",
      400
    );
  }

  const userLimit = await phoneUserRateLimiter.check(input.userId);
  if (!userLimit.allowed) {
    throw new PhoneError(
      "RATE_LIMITED",
      "Too many verification requests. Please wait before trying again.",
      429,
      userLimit.retryAfterSeconds
    );
  }

  const targetLimit = await phoneTargetRateLimiter.check(normalizedPhone);
  if (!targetLimit.allowed) {
    throw new PhoneError(
      "RATE_LIMITED",
      "Too many verification attempts for this mobile number. Please wait.",
      429,
      targetLimit.retryAfterSeconds
    );
  }

  await connectToDatabase();
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("Database connection not ready");
  }

  const owner = await db.collection<RawUserDoc>("user").findOne({
    ...buildNotCurrentUserFilter(input.userId),
    phone: normalizedPhone,
    phoneVerified: true,
  });

  if (owner) {
    throw new PhoneError(
      "PHONE_IN_USE",
      "This mobile number is already verified on another account.",
      409
    );
  }

  const code = randomInt(100_000, 1_000_000).toString();
  const codeHash = hashOtpCode(code);
  const expiresAt = new Date(Date.now() + PHONE_OTP_TTL_MS);

  await PhoneVerification.findOneAndUpdate(
    { userId: input.userId, phone: normalizedPhone },
    {
      $set: {
        codeHash,
        attempts: 0,
        expiresAt,
      },
    },
    { upsert: true, returnDocument: "after" }
  ).exec();

  try {
    await sendPhoneVerificationEmail(
      input.userEmail,
      maskPhone(normalizedPhone),
      code
    );
  } catch (err) {
    logger.warn(
      { userId: input.userId, error: (err as Error).message },
      "Failed to send phone verification code"
    );
    throw new PhoneError(
      "DELIVERY_FAILED",
      "Failed to send verification code. Please try again.",
      502
    );
  }

  return {
    phone: normalizedPhone,
    expiresInSeconds: Math.floor(PHONE_OTP_TTL_MS / 1000),
  };
}

export async function verifyPhoneNumber(input: {
  userId: string;
  phone: string;
  code: string;
  defaultCountry?: CountryCode;
  inviteToken?: string | null;
}): Promise<{
  phone: string;
  phoneVerified: boolean;
  acceptedInvitesCount: number;
  conversationIds: string[];
}> {
  const normalizedPhone = normalizePhoneToE164(
    input.phone,
    input.defaultCountry ?? "US"
  );
  if (!normalizedPhone) {
    throw new PhoneError(
      "INVALID_PHONE",
      "Please enter a valid mobile number (e.g. +14155552671).",
      400
    );
  }

  await connectToDatabase();
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("Database connection not ready");
  }

  const record = await PhoneVerification.findOne({
    userId: input.userId,
    phone: normalizedPhone,
  }).exec();

  if (!record) {
    throw new PhoneError(
      "OTP_EXPIRED",
      "Verification code expired or not found. Please request a new code.",
      400
    );
  }

  if (record.expiresAt <= new Date()) {
    await PhoneVerification.deleteOne({ _id: record._id }).exec();
    throw new PhoneError(
      "OTP_EXPIRED",
      "Verification code has expired. Please request a new code.",
      400
    );
  }

  if (record.attempts >= MAX_PHONE_OTP_ATTEMPTS) {
    throw new PhoneError(
      "TOO_MANY_ATTEMPTS",
      "Too many invalid attempts. Please request a new verification code.",
      429,
      600
    );
  }

  const expectedBuf = Buffer.from(record.codeHash, "hex");
  const suppliedBuf = Buffer.from(hashOtpCode(input.code.trim()), "hex");
  const isMatch =
    expectedBuf.length === suppliedBuf.length &&
    timingSafeEqual(expectedBuf, suppliedBuf);

  if (!isMatch) {
    await PhoneVerification.updateOne(
      { _id: record._id },
      { $inc: { attempts: 1 } }
    ).exec();
    throw new PhoneError(
      "OTP_INVALID",
      "Invalid verification code. Please check and try again.",
      400
    );
  }

  // Ensure another user didn't claim this phone concurrently
  const owner = await db.collection<RawUserDoc>("user").findOne({
    ...buildNotCurrentUserFilter(input.userId),
    phone: normalizedPhone,
    phoneVerified: true,
  });

  if (owner) {
    throw new PhoneError(
      "PHONE_IN_USE",
      "This mobile number is already verified on another account.",
      409
    );
  }

  const objectId = mongoose.Types.ObjectId.isValid(input.userId)
    ? new mongoose.Types.ObjectId(input.userId)
    : null;

  try {
    await db.collection("user").updateOne(
      {
        $or: [
          ...(objectId ? [{ _id: objectId }] : []),
          { _id: input.userId as unknown as mongoose.Types.ObjectId },
          { id: input.userId },
        ],
      },
      {
        $set: {
          phone: normalizedPhone,
          phoneVerified: true,
          updatedAt: new Date(),
        },
      }
    );
  } catch (err) {
    const mongoErr = err as { code?: number };
    if (mongoErr.code === 11000) {
      throw new PhoneError(
        "PHONE_IN_USE",
        "This mobile number is already verified on another account.",
        409
      );
    }
    throw err;
  }

  await PhoneVerification.deleteOne({ _id: record._id }).exec();

  // Accept any pending phone (or email/ref) invites immediately
  const accepted = await acceptPendingInvitesForUser({
    userId: input.userId,
    inviteToken: input.inviteToken,
  });

  return {
    phone: normalizedPhone,
    phoneVerified: true,
    acceptedInvitesCount: accepted.acceptedCount,
    conversationIds: accepted.conversationIds,
  };
}
