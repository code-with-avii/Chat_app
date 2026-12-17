import { NextResponse, type NextRequest } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { connectToDatabase } from "@/lib/db";
import { Invite } from "@/server/models/Invite";
import { getOrCreateDirect } from "@/server/services/conversation.service";
import mongoose from "mongoose";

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
    const image = parsed.image && parsed.image.trim() !== "" ? parsed.image.trim() : null;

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
      console.warn("Better Auth updateUser warning:", authErr);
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
            ...(objectId ? [{ _id: objectId }] : [{ _id: userId as unknown as mongoose.Types.ObjectId }]),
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

      // Check for pending invites sent to this user's email
      const userEmail = session.user.email?.toLowerCase();
      if (userEmail) {
        try {
          const pendingInvites = await Invite.find({
            value: userEmail,
            status: "pending",
          }).exec();

          for (const inv of pendingInvites) {
            try {
              const convResult = await getOrCreateDirect({
                userId: inv.inviterId,
                otherId: session.user.id,
              });

              inv.status = "accepted";
              await inv.save();

              if (globalThis.io) {
                const io = globalThis.io;
                const convIdStr = convResult._id.toString();
                const convRoom = `conv:${convIdStr}`;
                io.in(`user:${inv.inviterId}`).socketsJoin(convRoom);
                io.in(`user:${session.user.id}`).socketsJoin(convRoom);

                const payload = {
                  _id: convIdStr,
                  members: convResult.members,
                  isGroup: false,
                  name: convResult.name,
                  directKey: convResult.directKey,
                  lastMessage: null,
                  unreadCounts:
                    convResult.unreadCounts instanceof Map
                      ? Object.fromEntries(convResult.unreadCounts)
                      : convResult.unreadCounts || {},
                  memberUsers: convResult.memberUsers,
                  unreadCount: 0,
                  createdAt: convResult.createdAt.toISOString(),
                  updatedAt: convResult.updatedAt.toISOString(),
                };

                io.to(`user:${inv.inviterId}`).emit("conversation:created", payload);
                io.to(`user:${session.user.id}`).emit("conversation:created", payload);
                io.to(`user:${inv.inviterId}`).emit("conversation:new", payload);
                io.to(`user:${session.user.id}`).emit("conversation:new", payload);
              }
            } catch (singleInviteErr) {
              console.warn("Failed to accept pending invite:", singleInviteErr);
            }
          }
        } catch (inviteSearchErr) {
          console.warn("Error looking up pending invites:", inviteSearchErr);
        }
      }
    }

    return NextResponse.json({
      success: true,
      user: {
        ...session.user,
        name,
        image,
        onboarded: true,
      },
    });
  } catch (err: unknown) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "Validation failed" },
        { status: 400 }
      );
    }
    const error = err as { message?: string };
    return NextResponse.json(
      { error: error.message || "Failed to complete onboarding" },
      { status: 500 }
    );
  }
}
