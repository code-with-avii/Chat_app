import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/session";
import {
  createHttpRateLimiter,
  rateLimitExceededResponse,
} from "@/lib/http-rate-limit";
import {
  listConversations,
  searchUsers,
  getOrCreateDirect,
  createGroupConversation,
  type ConversationWithMembers,
} from "@/server/services/conversation.service";
import type { ConversationPayload } from "@/types/socket-events";

import {
  createConversationBodySchema,
  defaultDirectBodySchema,
} from "@/server/schemas/conversation.schemas";

function notifyNewConversation(
  conv: ConversationWithMembers & { isNew?: boolean },
  creatorId: string
) {
  if (!globalThis.io) return;
  const io = globalThis.io;
  const convIdStr = conv._id.toString();
  const convRoom = `conv:${convIdStr}`;

  const payload: ConversationPayload = {
    _id: convIdStr,
    members: conv.members,
    isGroup: conv.isGroup,
    name: conv.name,
    directKey: conv.directKey,
    lastMessage: conv.lastMessage
      ? {
          text: conv.lastMessage.text,
          imageUrl: conv.lastMessage.imageUrl,
          sender: conv.lastMessage.sender,
          createdAt: conv.lastMessage.createdAt.toISOString(),
        }
      : null,
    unreadCounts:
      conv.unreadCounts instanceof Map
        ? Object.fromEntries(conv.unreadCounts)
        : conv.unreadCounts || {},
    memberUsers: conv.memberUsers,
    unreadCount: 0,
    createdAt: conv.createdAt.toISOString(),
    updatedAt: conv.updatedAt.toISOString(),
  };

  // Both users' sockets join the conversation room
  for (const memberId of conv.members) {
    io.in(`user:${memberId}`).socketsJoin(convRoom);
  }

  // Emit conversation:created / conversation:new:
  // If newly created direct conversation without messages, emit ONLY to creator (no empty chats for recipient)
  // Recipient receives conversation:created when first message is sent!
  if (!conv.isGroup && conv.isNew && !conv.lastMessage) {
    io.to(`user:${creatorId}`).emit("conversation:created", payload);
    io.to(`user:${creatorId}`).emit("conversation:new", payload);
  } else {
    for (const memberId of conv.members) {
      io.to(`user:${memberId}`).emit("conversation:created", payload);
      io.to(`user:${memberId}`).emit("conversation:new", payload);
    }
  }
}

export async function GET(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = request.nextUrl;
    const query = searchParams.get("q");

    // If query string present: search users
    if (query !== null) {
      const trimmed = query.trim();
      if (!trimmed) {
        return NextResponse.json([], {
          headers: { "Cache-Control": "no-store, max-age=0" },
        });
      }

      const users = await searchUsers({
        query: trimmed,
        excludeId: session.user.id,
      });

      return NextResponse.json(users, {
        headers: { "Cache-Control": "no-store, max-age=0" },
      });
    }

    // Default: list all conversations for current user
    const conversations = await listConversations({ userId: session.user.id });

    return NextResponse.json(conversations, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error: unknown) {
    const err = error as { message?: string };
    return NextResponse.json(
      { error: err.message || "Failed to process conversations request" },
      { status: 500 }
    );
  }
}

const conversationCreateLimiter = createHttpRateLimiter(
  "relay:http:conv-create",
  [
    { limit: 20, windowMs: 60_000 },
    { limit: 200, windowMs: 86_400_000 },
  ]
);

export async function POST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateResult = await conversationCreateLimiter.check(session.user.id);
    if (!rateResult.allowed) {
      return rateLimitExceededResponse(
        rateResult,
        "Too many conversation creation requests. Please slow down."
      );
    }

    const json = await request.json();

    // Check for standard direct DM format without explicit isGroup flag
    const directParse = defaultDirectBodySchema.safeParse(json);
    if (directParse.success) {
      const targetUserId = (directParse.data.otherId || directParse.data.otherUserId)!;
      const conversation = await getOrCreateDirect({
        userId: session.user.id,
        otherId: targetUserId,
      });

      notifyNewConversation(conversation, session.user.id);

      return NextResponse.json(conversation, {
        status: conversation.isNew ? 201 : 200,
        headers: { "Cache-Control": "no-store" },
      });
    }

    // Discriminated union for explicit group vs direct creation
    const parseResult = createConversationBodySchema.safeParse(json);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Invalid request body", details: parseResult.error.format() },
        { status: 400 }
      );
    }

    const body = parseResult.data;

    if (!body.isGroup) {
      const targetUserId = (body.otherId || body.otherUserId)!;
      const conversation = await getOrCreateDirect({
        userId: session.user.id,
        otherId: targetUserId,
      });

      notifyNewConversation(conversation, session.user.id);

      return NextResponse.json(conversation, {
        status: conversation.isNew ? 201 : 200,
        headers: { "Cache-Control": "no-store" },
      });
    }

    const groupConversation = await createGroupConversation({
      name: body.name,
      creatorId: session.user.id,
      memberIds: body.memberIds,
    });

    notifyNewConversation(groupConversation, session.user.id);

    return NextResponse.json(groupConversation, {
      status: 201,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error: unknown) {
    const err = error as { message?: string };
    return NextResponse.json(
      { error: err.message || "Failed to create conversation" },
      { status: 400 }
    );
  }
}
