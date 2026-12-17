import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { NextRequest } from "next/server";
import * as emailLib from "@/lib/email";
import { Invite } from "@/server/models/Invite";
import { Conversation } from "@/server/models/Conversation";
import { PhoneVerification } from "@/server/models/PhoneVerification";
import {
  acceptPendingInvitesForUser,
  createInvite,
  hashInviteToken,
  InviteError,
} from "@/server/services/invite.service";
import {
  PhoneError,
  requestPhoneVerification,
  verifyPhoneNumber,
} from "@/server/services/phone.service";

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create({
    instance: { ip: "127.0.0.1" },
  });
  const uri = mongod.getUri();
  process.env.MONGODB_URI = uri;
  await mongoose.connect(uri);
  await Invite.syncIndexes();
  await Conversation.syncIndexes();
  await PhoneVerification.syncIndexes();
}, 60000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  if (mongoose.connection.db) {
    const collections = await mongoose.connection.db.collections();
    for (const col of collections) {
      await col.deleteMany({});
    }
  }
});

async function seedUser(opts: {
  id: string;
  name: string;
  email: string;
  emailVerified?: boolean;
  phone?: string | null;
  phoneVerified?: boolean;
}) {
  const db = mongoose.connection.db!;
  await db.collection("user").insertOne({
    _id: new mongoose.Types.ObjectId(opts.id),
    name: opts.name,
    email: opts.email.toLowerCase(),
    emailVerified: opts.emailVerified ?? true,
    phone: opts.phone ?? null,
    phoneVerified: opts.phoneVerified ?? false,
    discoverableByEmail: true,
    discoverableByPhone: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

describe("Email & Mobile Invite Flow", () => {
  it("normalizes email/phone, hashes token, strips ?invite= PII, and generates WhatsApp URL for phone invites", async () => {
    const inviterId = new mongoose.Types.ObjectId().toString();
    await seedUser({
      id: inviterId,
      name: "Alice <script>alert(1)</script>\r\n",
      email: "alice@example.com",
      phone: "+14155550100",
      phoneVerified: true,
    });

    const emailSpy = vi
      .spyOn(emailLib, "sendInviteEmail")
      .mockResolvedValue({ success: true, simulated: true });

    const emailInvite = await createInvite({
      inviterId,
      inviterEmail: "alice@example.com",
      inviterName: "Alice <script>\r\n",
      channel: "email",
      value: "  BOB@Example.COM ",
      origin: "https://relay.example.com/",
    });

    expect(emailInvite.value).toBe("bob@example.com");
    expect(emailInvite.inviteLink).toMatch(
      /^https:\/\/relay\.example\.com\/login\?ref=[a-f0-9]{64}$/
    );
    expect(emailInvite.inviteLink).not.toContain("invite=");
    expect(emailInvite.inviteLink).not.toContain("bob@example.com");

    // Verify sanitized name passed to email sender
    expect(emailSpy).toHaveBeenCalledTimes(1);
    const [, sentName] = emailSpy.mock.calls[0];
    expect(sentName).not.toContain("<");
    expect(sentName).not.toContain("\r");
    expect(sentName).not.toContain("\n");

    // Verify DB stores tokenHash, never plaintext token
    const refToken = new URL(emailInvite.inviteLink).searchParams.get("ref")!;
    const dbInvite = await Invite.findById(emailInvite.inviteId).lean();
    expect(dbInvite?.tokenHash).toBe(hashInviteToken(refToken));
    expect((dbInvite as unknown as { token?: string })?.token).toBeUndefined();

    // Phone invite normalization & WhatsApp share URL
    const phoneInvite = await createInvite({
      inviterId,
      inviterEmail: "alice@example.com",
      inviterName: "Alice",
      channel: "phone",
      value: "(415) 555-2671",
      defaultCountry: "US",
      origin: "https://relay.example.com",
    });

    expect(phoneInvite.value).toBe("+14155552671");
    expect(phoneInvite.inviteLink).toMatch(
      /^https:\/\/relay\.example\.com\/login\?ref=[a-f0-9]{64}$/
    );
    expect(phoneInvite.whatsappUrl).toContain("https://wa.me/14155552671?text=");
    expect(phoneInvite.shareText).toContain(phoneInvite.inviteLink);
  });

  it("blocks self-invite, existing user invite, duplicate pending invite, and per-recipient limit", async () => {
    const aliceId = new mongoose.Types.ObjectId().toString();
    const bobId = new mongoose.Types.ObjectId().toString();

    await seedUser({
      id: aliceId,
      name: "Alice",
      email: "alice@example.com",
      phone: "+14155550101",
      phoneVerified: true,
    });
    await seedUser({
      id: bobId,
      name: "Bob",
      email: "bob@example.com",
      phone: "+14155550102",
      phoneVerified: true,
    });

    vi.spyOn(emailLib, "sendInviteEmail").mockResolvedValue({
      success: true,
      simulated: true,
    });

    // Self-invite email & phone
    await expect(
      createInvite({
        inviterId: aliceId,
        channel: "email",
        value: "ALICE@example.com",
        origin: "http://localhost:3000",
      })
    ).rejects.toMatchObject({ status: 400, code: "SELF_INVITE" });

    await expect(
      createInvite({
        inviterId: aliceId,
        channel: "phone",
        value: "+1 (415) 555-0101",
        origin: "http://localhost:3000",
      })
    ).rejects.toMatchObject({ status: 400, code: "SELF_INVITE" });

    // Existing registered user
    await expect(
      createInvite({
        inviterId: aliceId,
        channel: "email",
        value: "bob@example.com",
        origin: "http://localhost:3000",
      })
    ).rejects.toMatchObject({ status: 409, code: "USER_EXISTS" });

    await expect(
      createInvite({
        inviterId: aliceId,
        channel: "phone",
        value: "+14155550102",
        origin: "http://localhost:3000",
      })
    ).rejects.toMatchObject({ status: 409, code: "USER_EXISTS" });

    // Duplicate pending invite from same inviter
    await createInvite({
      inviterId: aliceId,
      channel: "email",
      value: "charlie@example.com",
      origin: "http://localhost:3000",
    });

    await expect(
      createInvite({
        inviterId: aliceId,
        channel: "email",
        value: "CHARLIE@example.com",
        origin: "http://localhost:3000",
      })
    ).rejects.toMatchObject({ status: 409, code: "DUPLICATE_INVITE" });

    // Per-recipient rate limit across multiple inviters (3 per 24h)
    const inv2 = new mongoose.Types.ObjectId().toString();
    const inv3 = new mongoose.Types.ObjectId().toString();
    const inv4 = new mongoose.Types.ObjectId().toString();
    await seedUser({ id: inv2, name: "U2", email: "u2@example.com" });
    await seedUser({ id: inv3, name: "U3", email: "u3@example.com" });
    await seedUser({ id: inv4, name: "U4", email: "u4@example.com" });

    await createInvite({
      inviterId: inv2,
      channel: "email",
      value: "charlie@example.com",
      origin: "http://localhost:3000",
    });
    await createInvite({
      inviterId: inv3,
      channel: "email",
      value: "charlie@example.com",
      origin: "http://localhost:3000",
    });

    await expect(
      createInvite({
        inviterId: inv4,
        channel: "email",
        value: "charlie@example.com",
        origin: "http://localhost:3000",
      })
    ).rejects.toMatchObject({ status: 429, code: "RECIPIENT_RATE_LIMITED" });
  });

  it("rolls back the Invite document and throws 502 when email delivery fails", async () => {
    const aliceId = new mongoose.Types.ObjectId().toString();
    await seedUser({ id: aliceId, name: "Alice", email: "alice@example.com" });

    vi.spyOn(emailLib, "sendInviteEmail").mockRejectedValue(
      new Error("Resend API error")
    );

    await expect(
      createInvite({
        inviterId: aliceId,
        channel: "email",
        value: "failtarget@example.com",
        origin: "http://localhost:3000",
      })
    ).rejects.toBeInstanceOf(InviteError);

    const count = await Invite.countDocuments({ value: "failtarget@example.com" });
    expect(count).toBe(0);
  });

  it("checks emailVerified and expiresAt on acceptance, accepts atomically once, and connects both users", async () => {
    const aliceId = new mongoose.Types.ObjectId().toString();
    const bobId = new mongoose.Types.ObjectId().toString();

    await seedUser({ id: aliceId, name: "Alice", email: "alice@example.com" });

    vi.spyOn(emailLib, "sendInviteEmail").mockResolvedValue({
      success: true,
      simulated: true,
    });

    // 1. Alice creates an expired invite and a valid invite BEFORE Bob signs up
    const expiredTokenHash = hashInviteToken("a".repeat(64));
    await Invite.create({
      inviterId: aliceId,
      channel: "email",
      value: "bob-pending@example.com",
      tokenHash: expiredTokenHash,
      expiresAt: new Date(Date.now() - 60_000),
      status: "pending",
    });

    const validInvite = await createInvite({
      inviterId: aliceId,
      channel: "email",
      value: "bob-pending@example.com",
      origin: "http://localhost:3000",
    });

    // 2. Bob signs up with unverified email -> MUST NOT accept any invite
    await seedUser({
      id: bobId,
      name: "Bob",
      email: "bob-pending@example.com",
      emailVerified: false,
    });

    const unverifiedRes = await acceptPendingInvitesForUser({ userId: bobId });
    expect(unverifiedRes.acceptedCount).toBe(0);

    // Mark Bob's emailVerified: true
    await mongoose.connection.db!.collection("user").updateOne(
      { _id: new mongoose.Types.ObjectId(bobId) },
      { $set: { emailVerified: true } }
    );

    // Concurrent acceptance runs: only 1 claims the valid invite; expired invite becomes "expired"
    const [res1, res2] = await Promise.all([
      acceptPendingInvitesForUser({ userId: bobId }),
      acceptPendingInvitesForUser({ userId: bobId }),
    ]);

    expect(res1.acceptedCount + res2.acceptedCount).toBe(1);
    const convCount = await Conversation.countDocuments({
      members: { $all: [aliceId, bobId] },
    });
    expect(convCount).toBe(1);

    const refreshedValid = await Invite.findById(validInvite.inviteId).lean();
    expect(refreshedValid?.status).toBe("accepted");
    expect(refreshedValid?.acceptedByUserId).toBe(bobId);

    const expiredDoc = await Invite.findOne({ tokenHash: expiredTokenHash }).lean();
    expect(expiredDoc?.status).toBe("expired");
  });

  it("verifies phone via 6-digit OTP and auto-accepts pending phone invites", async () => {
    const aliceId = new mongoose.Types.ObjectId().toString();
    const bobId = new mongoose.Types.ObjectId().toString();

    await seedUser({ id: aliceId, name: "Alice", email: "alice@example.com" });
    await seedUser({
      id: bobId,
      name: "Bob",
      email: "bob@example.com",
      emailVerified: true,
      phoneVerified: false,
    });

    await createInvite({
      inviterId: aliceId,
      channel: "phone",
      value: "+14155553333",
      origin: "http://localhost:3000",
    });

    let capturedCode = "";
    vi.spyOn(emailLib, "sendPhoneVerificationEmail").mockImplementation(
      async (_email, _masked, code) => {
        capturedCode = code;
        return { success: true, simulated: true };
      }
    );

    const reqRes = await requestPhoneVerification({
      userId: bobId,
      userEmail: "bob@example.com",
      phone: "(415) 555-3333",
      defaultCountry: "US",
    });
    expect(reqRes.phone).toBe("+14155553333");
    expect(capturedCode).toMatch(/^\d{6}$/);

    // Wrong OTP is rejected
    await expect(
      verifyPhoneNumber({
        userId: bobId,
        phone: "+14155553333",
        code: capturedCode === "000000" ? "111111" : "000000",
      })
    ).rejects.toBeInstanceOf(PhoneError);

    // Valid OTP marks phoneVerified: true and accepts the pending phone invite
    const verifyRes = await verifyPhoneNumber({
      userId: bobId,
      phone: "+14155553333",
      code: capturedCode,
    });

    expect(verifyRes.phone).toBe("+14155553333");
    expect(verifyRes.phoneVerified).toBe(true);
    expect(verifyRes.acceptedInvitesCount).toBe(1);
    expect(verifyRes.conversationIds).toHaveLength(1);

    const bobDoc = await mongoose.connection.db!
      .collection("user")
      .findOne({ _id: new mongoose.Types.ObjectId(bobId) });
    expect(bobDoc?.phone).toBe("+14155553333");
    expect(bobDoc?.phoneVerified).toBe(true);
  });

  it("route POST /api/invites returns 502 on email error and hides raw errors on 500", async () => {
    const aliceId = new mongoose.Types.ObjectId().toString();
    await seedUser({ id: aliceId, name: "Alice", email: "alice@example.com" });

    const sendInviteMock = vi.fn().mockRejectedValueOnce(new Error("SMTP secret leak"));

    vi.resetModules();
    vi.doMock("@/lib/session", () => ({
      getSession: vi.fn(async () => ({
        user: { id: aliceId, name: "Alice", email: "alice@example.com" },
      })),
    }));
    vi.doMock("@/lib/email", () => ({
      sendInviteEmail: sendInviteMock,
      sendOtpEmail: vi.fn(),
      sendPhoneVerificationEmail: vi.fn(),
    }));

    const { POST } = await import("@/app/api/invites/route");

    // Invalid email -> 400
    const badRes = await POST(
      new NextRequest("http://localhost:3000/api/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "email", value: "not-an-email" }),
      })
    );
    expect(badRes.status).toBe(400);

    // Email failure -> 502 (not 201!) and does not leak raw SMTP error
    const failRes = await POST(
      new NextRequest("http://localhost:3000/api/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "email", value: "newfriend@example.com" }),
      })
    );
    expect(failRes.status).toBe(502);
    const failBody = await failRes.json();
    expect(failBody.error).not.toContain("SMTP secret leak");

    vi.doUnmock("@/lib/session");
    vi.doUnmock("@/lib/email");
  });
});
