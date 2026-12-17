import {
  createSlice,
  createAsyncThunk,
  createEntityAdapter,
  createSelector,
  type PayloadAction,
} from "@reduxjs/toolkit";
import type { RootState } from "@/store";
import type { MessagePayload } from "@/types/socket-events";
import { fetchMessagesApi } from "./api";

export interface UIMessage {
  _id: string;
  tempId?: string;
  conversationId: string;
  sender: string;
  text?: string;
  imageUrl?: string;
  readBy: string[];
  status: "sent" | "delivered" | "read";
  deliveryStatus?: "sending" | "sent" | "failed";
  createdAt: string;
  updatedAt: string;
}

const messagesAdapter = createEntityAdapter<UIMessage, string>({
  selectId: (m) => m._id,
  sortComparer: (a, b) =>
    new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
});

export interface ConversationPaginationMeta {
  hasMore: boolean;
  nextCursor?: string;
  status: "idle" | "loading" | "succeeded" | "failed";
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
      messages: data.messages.map((m) => ({
        _id: m._id.toString(),
        conversationId: m.conversationId.toString(),
        sender: m.sender,
        text: m.text || undefined,
        imageUrl: m.imageUrl || undefined,
        readBy: m.readBy,
        status: m.status,
        deliveryStatus: "sent" as const,
        createdAt:
          typeof m.createdAt === "string"
            ? m.createdAt
            : m.createdAt.toISOString(),
        updatedAt:
          typeof m.updatedAt === "string"
            ? m.updatedAt
            : m.updatedAt.toISOString(),
      })),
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
      const uiMsg: UIMessage = {
        _id: msg._id,
        conversationId: msg.conversationId,
        sender: msg.sender,
        text: msg.text,
        imageUrl: msg.imageUrl,
        readBy: msg.readBy,
        status: msg.status,
        deliveryStatus: "sent",
        createdAt:
          typeof msg.createdAt === "string"
            ? msg.createdAt
            : msg.createdAt.toISOString(),
        updatedAt:
          typeof msg.updatedAt === "string"
            ? msg.updatedAt
            : msg.updatedAt.toISOString(),
      };

      messagesAdapter.upsertOne(state, uiMsg);
    },
    messageOptimisticAdded(state, action: PayloadAction<UIMessage>) {
      messagesAdapter.addOne(state, action.payload);
    },
    messageSendSucceeded(
      state,
      action: PayloadAction<{ tempId: string; message: MessagePayload }>
    ) {
      const { tempId, message } = action.payload;
      messagesAdapter.removeOne(state, tempId);

      messagesAdapter.upsertOne(state, {
        _id: message._id,
        tempId,
        conversationId: message.conversationId,
        sender: message.sender,
        text: message.text,
        imageUrl: message.imageUrl,
        readBy: message.readBy,
        status: message.status,
        deliveryStatus: "sent",
        createdAt:
          typeof message.createdAt === "string"
            ? message.createdAt
            : message.createdAt.toISOString(),
        updatedAt:
          typeof message.updatedAt === "string"
            ? message.updatedAt
            : message.updatedAt.toISOString(),
      });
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
    messagesMarkedRead(
      state,
      action: PayloadAction<{ conversationId: string; userId: string }>
    ) {
      const { conversationId, userId } = action.payload;
      for (const id of state.ids) {
        const msg = state.entities[id];
        if (msg && msg.conversationId === conversationId) {
          if (!msg.readBy.includes(userId)) {
            msg.readBy.push(userId);
          }
          msg.status = "read";
        }
      }
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchMessagesThunk.pending, (state, action) => {
        const { conversationId } = action.meta.arg;
        state.conversationsMeta[conversationId] = {
          hasMore: state.conversationsMeta[conversationId]?.hasMore ?? true,
          nextCursor: state.conversationsMeta[conversationId]?.nextCursor,
          status: "loading",
        };
      })
      .addCase(fetchMessagesThunk.fulfilled, (state, action) => {
        const { conversationId, messages, nextCursor, hasMore } = action.payload;
        messagesAdapter.upsertMany(state, messages);
        state.conversationsMeta[conversationId] = {
          hasMore,
          nextCursor,
          status: "succeeded",
        };
      })
      .addCase(fetchMessagesThunk.rejected, (state, action) => {
        const { conversationId } = action.meta.arg;
        state.conversationsMeta[conversationId] = {
          hasMore: state.conversationsMeta[conversationId]?.hasMore ?? false,
          nextCursor: state.conversationsMeta[conversationId]?.nextCursor,
          status: "failed",
        };
      });
  },
});

export const {
  messageReceived,
  messageOptimisticAdded,
  messageSendSucceeded,
  messageSendFailed,
  messagesMarkedRead,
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
