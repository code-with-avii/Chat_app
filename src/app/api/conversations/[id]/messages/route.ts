import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { isValidCloudinaryUserUploadUrl } from "@/lib/cloudinary-url";
import {
  getMessages,
  createMessage,
  markRead,
} from "@/server/services/message.service";
import { clientMessageIdSchema } from "@/server/schemas/message.schemas";
import { publishToConversation } from "@/server/realtime/publisher";

export const runtime = "nodejs";
export const maxDuration = 30;

const postMessageBodySchema = z
  .object({
    text: z.string().trim().max(5000).optional(),
    imageUrl: z.string().url("Invalid image URL").optional(),
    clientMessageId: clientMessageIdSchema.optional(),
    replyToMessageId: z.string().trim().min(1).optional(),
  })
  .refine((data) => data.text || data.imageUrl, {
    message: "Message must contain text or an image",
  });

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    if (!id) {
      return NextResponse.json(
        { error: "Conversation ID is required" },
        { status: 400 }
      );
    }

    const { searchParams } = request.nextUrl;
    const cursor = searchParams.get("cursor") || undefined;
    const rawLimit = searchParams.has("limit")
      ? parseInt(searchParams.get("limit")!, 10)
      : 30;
    const limit = Number.isFinite(rawLimit)
      ? Math.min(100, Math.max(1, rawLimit))
      : 30;

    const result = await getMessages({
      conversationId: id,
      userId: session.user.id,
      cursor,
      limit,
    });

    // Auto-mark conversation as read for the requesting user
    await markRead({ conversationId: id, userId: session.user.id });

    return NextResponse.json(result, {
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch (error: unknown) {
    const err = error as { message?: string };
    const status = err.message?.includes("Unauthorized") ? 403 : 500;
    return NextResponse.json(
      { error: err.message || "Failed to fetch messages" },
      { status }
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    if (!id) {
      return NextResponse.json(
        { error: "Conversation ID is required" },
        { status: 400 }
      );
    }

    const json = await request.json();
    const parseResult = postMessageBodySchema.safeParse(json);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Invalid message payload", details: parseResult.error.format() },
        { status: 400 }
      );
    }

    if (
      parseResult.data.imageUrl &&
      !isValidCloudinaryUserUploadUrl(parseResult.data.imageUrl, session.user.id)
    ) {
      return NextResponse.json(
        { error: "Invalid image URL or unauthorized upload path" },
        { status: 400 }
      );
    }

    const message = await createMessage({
      conversationId: id,
      sender: session.user.id,
      clientMessageId: parseResult.data.clientMessageId,
      text: parseResult.data.text,
      imageUrl: parseResult.data.imageUrl,
      replyToMessageId: parseResult.data.replyToMessageId,
    });

    // Real-time broadcast via event publisher when message was newly created
    if (!message.isDuplicate) {
      const messagePayload = {
        _id: message._id.toString(),
        conversationId: message.conversationId.toString(),
        sender: message.sender,
        ...(message.clientMessageId
          ? { clientMessageId: message.clientMessageId }
          : {}),
        text: message.text || undefined,
        imageUrl: message.imageUrl || undefined,
        ...(message.replyTo ? { replyTo: message.replyTo } : {}),
        reactions: message.reactions || [],
        deliveredTo: message.deliveredTo || [],
        readBy: message.readBy,
        status: message.status,
        createdAt: message.createdAt.toISOString(),
        updatedAt: message.updatedAt.toISOString(),
      };

      await publishToConversation(id, "message:new", messagePayload);
      await publishToConversation(id, "conversation:updated", {
        conversationId: id,
        lastMessage: {
          text: messagePayload.text,
          imageUrl: messagePayload.imageUrl,
          sender: messagePayload.sender,
          createdAt: messagePayload.createdAt,
        },
      });
    }

    return NextResponse.json(message, {
      status: message.isDuplicate ? 200 : 201,
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch (error: unknown) {
    const err = error as { message?: string };
    const status = err.message?.includes("Unauthorized") ? 403 : 400;
    return NextResponse.json(
      { error: err.message || "Failed to create message" },
      { status }
    );
  }
}
