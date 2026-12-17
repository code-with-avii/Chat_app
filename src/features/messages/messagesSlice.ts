import {
  createSlice,
  createAsyncThunk,
  createEntityAdapter,
  createSelector,
  type PayloadAction,
} from "@reduxjs/toolkit";
import type { RootState } from "@/store";
import type {
  MessageDeletedEvent,
  MessageDeliveredPayload,
  MessageEditedEvent,
  MessagePayload,
  MessageReactedEvent,
  MessageReaction,
  MessageReadPayload,
  MessageReplySnapshot,
  ResyncConversationResultPayload,
} from "@/types/socket-events";
import { fetchMessagesApi } from "./api";

export interface UIMessage {
  _id: string;
  tempId?: string;
  clientMessageId?: string;
  conversationId: string;
  sender: string;
  text?: string;
  imageUrl?: string;
  replyTo?: MessageReplySnapshot | null;
  reactions?: MessageReaction[];
  editedAt?: string | null;
  deletedForEveryoneAt?: string | null;
  deliveredTo?: string[];
  readBy: string[];
  status: "sent" | "delivered" | "read";
  deliveryStatus?: "sending" | "sent" | "failed";
  createdAt: string;
  updatedAt: string;
}

function toIsoString(value: string | Date): string {
  return typeof value === "string" ? value : value.toISOString();
}

function toUIMessage(msg: MessagePayload, tempId?: string): UIMessage {
  const isDeletedForAll = !!msg.deletedForEveryoneAt;
  return {
    _id: msg._id,
    ...(tempId ? { tempId } : {}),
    ...(msg.clientMessageId ? { clientMessageId: msg.clientMessageId } : {}),
    conversationId: msg.conversationId,
    sender: msg.sender,
    text: isDeletedForAll ? undefined : msg.text,
    imageUrl: isDeletedForAll ? undefined : msg.imageUrl,
    ...(msg.replyTo ? { replyTo: msg.replyTo } : {}),
    reactions: isDeletedForAll ? [] : msg.reactions || [],
    editedAt: msg.editedAt ? toIsoString(msg.editedAt) : null,
    deletedForEveryoneAt: msg.deletedForEveryoneAt
      ? toIsoString(msg.deletedForEveryoneAt)
      : null,
    deliveredTo: msg.deliveredTo || [],
    readBy: msg.readBy,
    status: msg.status,
    deliveryStatus: "sent",
    createdAt: toIsoString(msg.createdAt),
    updatedAt: toIsoString(msg.updatedAt),
  };
}

const messagesAdapter = createEntityAdapter<UIMessage, string>({
  selectId: (m) => m._id,
  sortComparer: (a, b) =>
    new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
});

export const DEFAULT_VIRTUOSO_START_INDEX = 100_000;

export interface ConversationPaginationMeta {
  hasMore: boolean;
  nextCursor?: string;
  status: "idle" | "loading" | "succeeded" | "failed";
  prependedCount?: number;
}

interface MessagesExtraState {
  conversationsMeta: Record<string, ConversationPaginationMeta>;
}

// Realistic initial mock messages so the thread renders immediately
const mockMessages: UIMessage[] = [
  {
    _id: "mock_msg_1",
    conversationId: "conv_mock_1",
    sender: "user_sarah",
    text: "Hey! Did you have a chance to look at the new 3-pane layout architecture?",
    readBy: ["user_sarah", "current_user"],
    status: "read",
    deliveryStatus: "sent",
    createdAt: new Date(Date.now() - 1000 * 60 * 15).toISOString(),
    updatedAt: new Date(Date.now() - 1000 * 60 * 15).toISOString(),
  },
  {
    _id: "mock_msg_2",
    conversationId: "conv_mock_1",
    sender: "current_user",
    text: "Yes, just reviewing it now. The 64px rail with Next dev tool clearance is a great touch.",
    readBy: ["current_user", "user_sarah"],
    status: "read",
    deliveryStatus: "sent",
    createdAt: new Date(Date.now() - 1000 * 60 * 10).toISOString(),
    updatedAt: new Date(Date.now() - 1000 * 60 * 10).toISOString(),
  },
  {
    _id: "mock_msg_3",
    conversationId: "conv_mock_1",
    sender: "current_user",
    text: "Also configured the dual-theme colors in globals.css so dark mode (#0B1120) and light mode look seamless.",
    readBy: ["current_user", "user_sarah"],
    status: "read",
    deliveryStatus: "sent",
    createdAt: new Date(Date.now() - 1000 * 60 * 10 + 25000).toISOString(), // within 60s of msg 2 -> grouped
    updatedAt: new Date(Date.now() - 1000 * 60 * 10 + 25000).toISOString(),
  },
  {
    _id: "mock_msg_4",
    conversationId: "conv_mock_1",
    sender: "user_sarah",
    text: "The new UI components look super crisp! Let's review the floating input dock.",
    readBy: ["user_sarah"],
    status: "delivered",
    deliveryStatus: "sent",
    createdAt: new Date(Date.now() - 1000 * 60 * 3).toISOString(),
    updatedAt: new Date(Date.now() - 1000 * 60 * 3).toISOString(),
  },
];

const isTestEnv = process.env.NODE_ENV === "test";

const initialBaseState = messagesAdapter.getInitialState<MessagesExtraState>({
  conversationsMeta: isTestEnv
    ? {}
    : {
        conv_mock_1: {
          hasMore: false,
          status: "succeeded",
        },
      },
});

const initialState = isTestEnv
  ? initialBaseState
  : messagesAdapter.setAll(initialBaseState, mockMessages);

export const fetchMessagesThunk = createAsyncThunk(
  "messages/fetchHistory",
  async ({
    conversationId,
    cursor,
    limit = 30,
  }: {
    conversationId: string;
    cursor?: string;
    limit?: number;
  }) => {
    const data = await fetchMessagesApi(conversationId, cursor, limit);
    return {
      conversationId,
      messages: data.messages.map((m) =>
        toUIMessage({
          _id: m._id.toString(),
          conversationId: m.conversationId.toString(),
          sender: m.sender,
          ...(m.clientMessageId ? { clientMessageId: m.clientMessageId } : {}),
          text: m.deletedForEveryoneAt ? undefined : m.text || undefined,
          imageUrl: m.deletedForEveryoneAt ? undefined : m.imageUrl || undefined,
          ...(m.replyTo ? { replyTo: m.replyTo } : {}),
          reactions: m.deletedForEveryoneAt ? [] : m.reactions || [],
          editedAt: m.editedAt || null,
          deletedForEveryoneAt: m.deletedForEveryoneAt || null,
          deliveredTo: m.deliveredTo || [],
          readBy: m.readBy,
          status: m.status,
          createdAt: m.createdAt,
          updatedAt: m.updatedAt,
        })
      ),
      nextCursor: data.nextCursor,
      hasMore: !!data.nextCursor,
    };
  }
);

const messagesSlice = createSlice({
  name: "messages",
  initialState,
  reducers: {
    messageReceived(state, action: PayloadAction<MessagePayload>) {
      const msg = action.payload;
      if (msg.clientMessageId) {
        messagesAdapter.removeOne(state, msg.clientMessageId);
      }
      messagesAdapter.upsertOne(
        state,
        toUIMessage(msg, msg.clientMessageId)
      );
    },
    messageOptimisticAdded(state, action: PayloadAction<UIMessage>) {
      messagesAdapter.addOne(state, action.payload);
    },
    messageRetryQueued(state, action: PayloadAction<{ tempId: string }>) {
      const existing = state.entities[action.payload.tempId];
      if (existing) {
        existing.deliveryStatus = "sending";
      }
    },
    messageSendSucceeded(
      state,
      action: PayloadAction<{ tempId: string; message: MessagePayload }>
    ) {
      const { tempId, message } = action.payload;
      messagesAdapter.removeOne(state, tempId);
      if (message.clientMessageId && message.clientMessageId !== tempId) {
        messagesAdapter.removeOne(state, message.clientMessageId);
      }

      messagesAdapter.upsertOne(state, toUIMessage(message, tempId));
    },
    messageSendFailed(
      state,
      action: PayloadAction<{ tempId: string; error: string }>
    ) {
      const existing = state.entities[action.payload.tempId];
      if (existing) {
        existing.deliveryStatus = "failed";
      }
    },
    messagesResynced(
      state,
      action: PayloadAction<ResyncConversationResultPayload[]>
    ) {
      for (const item of action.payload) {
        const uiMessages = item.messages.map((msg) => {
          if (msg.clientMessageId) {
            messagesAdapter.removeOne(state, msg.clientMessageId);
          }
          return toUIMessage(msg, msg.clientMessageId);
        });
        if (uiMessages.length > 0) {
          messagesAdapter.upsertMany(state, uiMessages);
        }
        const existingMeta = state.conversationsMeta[item.conversationId];
        state.conversationsMeta[item.conversationId] = {
          hasMore: existingMeta?.hasMore ?? item.hasMore,
          nextCursor: existingMeta?.nextCursor,
          status: "succeeded",
        };
      }
    },
    messagesDelivered(state, action: PayloadAction<MessageDeliveredPayload>) {
      const { conversationId, userId, messageIds } = action.payload;
      const targetIds = new Set(messageIds);
      for (const id of state.ids) {
        if (!targetIds.has(id)) continue;
        const msg = state.entities[id];
        if (msg && msg.conversationId === conversationId) {
          if (!msg.deliveredTo) {
            msg.deliveredTo = [];
          }
          if (!msg.deliveredTo.includes(userId)) {
            msg.deliveredTo.push(userId);
          }
          if (msg.status === "sent") {
            msg.status = "delivered";
          }
        }
      }
    },
    messagesMarkedRead(state, action: PayloadAction<MessageReadPayload>) {
      const {
        conversationId,
        userId,
        lastReadMessageId,
        isGroup,
        allMembersRead,
      } = action.payload;

      const cutoffMsg = lastReadMessageId
        ? state.entities[lastReadMessageId]
        : undefined;
      const cutoffTime = cutoffMsg
        ? new Date(cutoffMsg.createdAt).getTime()
        : undefined;

      for (const id of state.ids) {
        const msg = state.entities[id];
        if (!msg || msg.conversationId !== conversationId) continue;

        if (
          cutoffTime !== undefined &&
          new Date(msg.createdAt).getTime() > cutoffTime
        ) {
          continue;
        }

        if (!msg.deliveredTo) {
          msg.deliveredTo = [];
        }
        if (!msg.deliveredTo.includes(userId)) {
          msg.deliveredTo.push(userId);
        }
        if (!msg.readBy.includes(userId)) {
          msg.readBy.push(userId);
        }

        if (!isGroup || allMembersRead) {
          msg.status = "read";
        } else if (msg.status === "sent") {
          msg.status = "delivered";
        }
      }
    },
    messageEdited(state, action: PayloadAction<MessageEditedEvent>) {
      const { conversationId, messageId, text, editedAt, updatedAt } =
        action.payload;
      const existing = state.entities[messageId];
      if (existing && existing.conversationId === conversationId) {
        existing.text = text;
        existing.editedAt = editedAt;
        existing.updatedAt = updatedAt;
      }
    },
    messageDeleted(state, action: PayloadAction<MessageDeletedEvent>) {
      const { conversationId, messageId, scope, deletedForEveryoneAt } =
        action.payload;
      const existing = state.entities[messageId];
      if (!existing || existing.conversationId !== conversationId) return;

      if (scope === "me") {
        messagesAdapter.removeOne(state, messageId);
      } else {
        existing.deletedForEveryoneAt =
          deletedForEveryoneAt || new Date().toISOString();
        existing.text = undefined;
        existing.imageUrl = undefined;
        existing.reactions = [];
      }
    },
    messageReacted(state, action: PayloadAction<MessageReactedEvent>) {
      const { conversationId, messageId, reactions } = action.payload;
      const existing = state.entities[messageId];
      if (existing && existing.conversationId === conversationId) {
        existing.reactions = reactions;
      }
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchMessagesThunk.pending, (state, action) => {
        const { conversationId } = action.meta.arg;
        const prev = state.conversationsMeta[conversationId];
        state.conversationsMeta[conversationId] = {
          hasMore: prev?.hasMore ?? true,
          nextCursor: prev?.nextCursor,
          status: "loading",
          prependedCount: prev?.prependedCount ?? 0,
        };
      })
      .addCase(fetchMessagesThunk.fulfilled, (state, action) => {
        const { conversationId, messages, nextCursor, hasMore } = action.payload;
        const prev = state.conversationsMeta[conversationId];
        const prevPrepended = prev?.prependedCount ?? 0;
        const isPrependPage = Boolean(action.meta?.arg?.cursor);
        const newlyPrepended = isPrependPage
          ? messages.filter((m) => !state.entities[m._id]).length
          : 0;

        messagesAdapter.upsertMany(state, messages);
        state.conversationsMeta[conversationId] = {
          hasMore,
          nextCursor,
          status: "succeeded",
          prependedCount: prevPrepended + newlyPrepended,
        };
      })
      .addCase(fetchMessagesThunk.rejected, (state, action) => {
        const { conversationId } = action.meta.arg;
        const prev = state.conversationsMeta[conversationId];
        state.conversationsMeta[conversationId] = {
          hasMore: prev?.hasMore ?? false,
          nextCursor: prev?.nextCursor,
          status: "failed",
          prependedCount: prev?.prependedCount ?? 0,
        };
      });
  },
});

export const {
  messageReceived,
  messageOptimisticAdded,
  messageRetryQueued,
  messageSendSucceeded,
  messageSendFailed,
  messagesResynced,
  messagesDelivered,
  messagesMarkedRead,
  messageEdited,
  messageDeleted,
  messageReacted,
} = messagesSlice.actions;

export const messagesReducer = messagesSlice.reducer;
export default messagesSlice.reducer;

// Selectors
const adapterSelectors = messagesAdapter.getSelectors<RootState>(
  (state) => state.messages
);

export const selectAllMessages = adapterSelectors.selectAll;

export const selectMessagesForConversation = createSelector(
  [selectAllMessages, (state: RootState, convId: string) => convId],
  (messages, convId) =>
    messages
      .filter((m) => m.conversationId === convId)
      .sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      )
);

export const selectConversationPaginationMeta = (
  state: RootState,
  convId: string
): ConversationPaginationMeta =>
  state.messages.conversationsMeta[convId] || {
    hasMore: true,
    status: "idle",
  };

export const selectConversationMeta = selectConversationPaginationMeta;

export function selectLastSeenMessageId(
  state: Pick<RootState, "messages">,
  conversationId: string
): string | undefined {
  let latestId: string | undefined;
  let latestTime = -1;

  for (const id of state.messages.ids) {
    const msg = state.messages.entities[id];
    if (
      !msg ||
      msg.conversationId !== conversationId ||
      msg.deliveryStatus === "sending" ||
      msg.deliveryStatus === "failed" ||
      msg._id.startsWith("temp_") ||
      msg._id.startsWith("cli_") ||
      msg._id.startsWith("mock_")
    ) {
      continue;
    }

    const time = new Date(msg.createdAt).getTime();
    if (time >= latestTime) {
      latestTime = time;
      latestId = msg._id;
    }
  }

  return latestId;
}
