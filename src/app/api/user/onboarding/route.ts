import { NextResponse, type NextRequest } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import mongoose from "mongoose";
import { auth } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { connectToDatabase } from "@/lib/db";
import { logger } from "@/lib/logger";
import { acceptPendingInvitesForUser } from "@/server/services/invite.service";

export const runtime = "nodejs";
export const maxDuration = 30;

const onboardingSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(40, "Name cannot exceed 40 characters"),
  image: z
    .string()
    .url("Invalid image URL")
    .optional()
    .nullable()
    .or(z.literal("")),
  inviteToken: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{32,128}$/i)
    .optional()
    .nullable()
    .or(z.literal("")),
});

export async function POST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const parsed = onboardingSchema.parse(body);
    const name = parsed.name.trim();
    const image =
      parsed.image && parsed.image.trim() !== "" ? parsed.image.trim() : null;
    const inviteToken =
      parsed.inviteToken && parsed.inviteToken.trim() !== ""
        ? parsed.inviteToken.trim()
        : undefined;

    const reqHeaders = await headers();

    // 1. Update through Better Auth API so session cache is updated
    try {
      await auth.api.updateUser({
        headers: reqHeaders,
        body: {
          name,
          image,
          onboarded: true,
        },
      });
    } catch (authErr) {
      logger.warn(
        { userId: session.user.id, error: (authErr as Error).message },
        "Better Auth updateUser warning during onboarding"
      );
    }

    // 2. Direct MongoDB update to ensure document consistency
    await connectToDatabase();
    const db = mongoose.connection.db;
    if (db) {
      const userId = session.user.id;
      const objectId = mongoose.Types.ObjectId.isValid(userId)
        ? new mongoose.Types.ObjectId(userId)
        : null;

      await db.collection("user").updateOne(
        {
          $or: [
            ...(objectId
              ? [{ _id: objectId }]
              : [{ _id: userId as unknown as mongoose.Types.ObjectId }]),
            { id: userId },
          ],
        },
        {
          $set: {
            name,
            image,
            onboarded: true,
            updatedAt: new Date(),
          },
        }
      );

      // 3. Accept eligible pending email, phone, and ref-token invites
      await acceptPendingInvitesForUser({
        userId: session.user.id,
        inviteToken,
      });
    }

    return NextResponse.json(
      {
        success: true,
        user: {
          ...session.user,
          name,
          image,
          onboarded: true,
        },
      },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } }
    );
  } catch (err: unknown) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "Validation failed" },
        { status: 400 }
      );
    }
    logger.error({ error: (err as Error).message }, "Failed to complete onboarding");
    return NextResponse.json(
      { error: "Failed to complete onboarding" },
      { status: 500 }
    );
  }
}
