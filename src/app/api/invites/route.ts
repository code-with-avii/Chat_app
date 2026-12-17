import { NextResponse, type NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { connectToDatabase } from "@/lib/db";
import { Invite } from "@/server/models/Invite";
import { sendInviteEmail } from "@/lib/email";

const inviteSchema = z.object({
  channel: z.enum(["email", "phone"]),
  value: z.string().trim().min(1, "Value is required"),
});

// Rate limit: 20 invites per day per user
const userDailyInvites = new Map<string, number[]>();

function checkInviteRateLimit(userId: string): boolean {
  const now = Date.now();
  const dayAgo = now - 86_400_000;
  let timestamps = userDailyInvites.get(userId) || [];
  timestamps = timestamps.filter((t) => t > dayAgo);

  if (timestamps.length >= 20) {
    userDailyInvites.set(userId, timestamps);
    return false;
  }

  timestamps.push(now);
  userDailyInvites.set(userId, timestamps);
  return true;
}

export async function POST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const parsed = inviteSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request payload", details: parsed.error.format() },
        { status: 400 }
      );
    }

    const { channel, value } = parsed.data;
    const inviterId = session.user.id;

    if (!checkInviteRateLimit(inviterId)) {
      return NextResponse.json(
        { error: "Daily invite limit reached (maximum 20 invites per day)." },
        { status: 429 }
      );
    }

    await connectToDatabase();

    const token = randomBytes(24).toString("hex");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    const invite = await Invite.create({
      inviterId,
      channel,
      value: channel === "email" ? value.toLowerCase() : value,
      token,
      expiresAt,
      status: "pending",
    });

    const origin =
      process.env.NEXT_PUBLIC_APP_URL ||
      request.nextUrl.origin ||
      "http://localhost:3000";

    const inviteLink = `${origin}/login?ref=${token}&invite=${encodeURIComponent(value)}`;

    if (channel === "email") {
      try {
        await sendInviteEmail(
          value.toLowerCase(),
          session.user.name || "A friend",
          inviteLink
        );
      } catch (emailErr) {
        console.warn("Failed to dispatch invite email:", emailErr);
      }
    }

    return NextResponse.json(
      {
        success: true,
        inviteId: invite._id.toString(),
        channel,
        value,
        inviteLink,
      },
      { status: 201 }
    );
  } catch (err: unknown) {
    const error = err as { message?: string };
    return NextResponse.json(
      { error: error.message || "Failed to create invite" },
      { status: 500 }
    );
  }
}
