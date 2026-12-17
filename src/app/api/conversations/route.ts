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
import { acceptPendingInvitesForUser } from "@/server/services/invite.service";
import {
  joinUsersToRoom,
  publishToUsers,
  serializeConversationPayload,
} from "@/server/realtime/publisher";

import {
  createConversationBodySchema,
  defaultDirectBodySchema,
} from "@/server/schemas/conversation.schemas";

export const runtime = "nodejs";
export const maxDuration = 30;

async function notifyNewConversation(
  conv: ConversationWithMembers & { isNew?: boolean },
  creatorId: string
): Promise<void> {
  const convIdStr = conv._id.toString();
  const convRoom = `conv:${convIdStr}`;
  const payload = serializeConversationPayload(conv);

  await joinUsersToRoom(conv.members, convRoom);

  const recipients =
    !conv.isGroup && conv.isNew && !conv.lastMessage ? [creatorId] : conv.members;

  await publishToUsers(recipients, "conversation:created", payload);
  await publishToUsers(recipients, "conversation:new", payload);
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
          headers: { "Cache-Control": "private, no-store, max-age=0" },
        });
      }

      const users = await searchUsers({
        query: trimmed,
        excludeId: session.user.id,
      });

      return NextResponse.json(users, {
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      });
    }

    // Ensure any verified pending email/phone invites are accepted idempotently
    await acceptPendingInvitesForUser({ userId: session.user.id });

    // Default: list all conversations for current user
    const conversations = await listConversations({ userId: session.user.id });

    return NextResponse.json(conversations, {
      headers: { "Cache-Control": "private, no-store, max-age=0" },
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

      await notifyNewConversation(conversation, session.user.id);

      return NextResponse.json(conversation, {
        status: conversation.isNew ? 201 : 200,
        headers: { "Cache-Control": "private, no-store, max-age=0" },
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

      await notifyNewConversation(conversation, session.user.id);

      return NextResponse.json(conversation, {
        status: conversation.isNew ? 201 : 200,
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      });
    }

    const groupConversation = await createGroupConversation({
      name: body.name,
      creatorId: session.user.id,
      memberIds: body.memberIds,
    });

    await notifyNewConversation(groupConversation, session.user.id);

    return NextResponse.json(groupConversation, {
      status: 201,
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch (error: unknown) {
    const err = error as { message?: string };
    return NextResponse.json(
      { error: err.message || "Failed to create conversation" },
      { status: 400 }
    );
  }
}
