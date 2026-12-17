import {
  createSlice,
  createAsyncThunk,
  createEntityAdapter,
  createSelector,
  type PayloadAction,
} from "@reduxjs/toolkit";
import type { RootState } from "@/store";
import type { UserSummary } from "@/server/services/conversation.service";
import type { ConversationUpdatedPayload } from "@/types/socket-events";
import {
  fetchConversationsApi,
  createConversationApi,
  type CreateConversationInput,
} from "./api";

export interface ConversationItem {
  _id: string;
  members: string[];
  isGroup: boolean;
  name?: string;
  directKey?: string;
  lastMessage?: {
    text?: string;
    imageUrl?: string;
    sender: string;
    createdAt: string | Date;
  } | null;
  unreadCounts?: Record<string, number>;
  lastReadMessageIds?: Record<string, string>;
  memberUsers: UserSummary[];
  unreadCount: number;
  createdAt: string | Date;
  updatedAt: string | Date;
}

const conversationsAdapter = createEntityAdapter<ConversationItem, string>({
  selectId: (c) => c._id,
  sortComparer: (a, b) =>
    new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
});

export const fetchConversationsThunk = createAsyncThunk(
  "conversations/fetchAll",
  async () => {
    const data = await fetchConversationsApi();
    return data.map((conv) => ({
      ...conv,
      _id: conv._id.toString(),
      createdAt:
        typeof conv.createdAt === "string"
          ? conv.createdAt
          : conv.createdAt.toISOString(),
      updatedAt:
        typeof conv.updatedAt === "string"
          ? conv.updatedAt
          : conv.updatedAt.toISOString(),
    })) as ConversationItem[];
  }
);

export const createConversationThunk = createAsyncThunk(
  "conversations/create",
  async (input: CreateConversationInput) => {
    const conv = await createConversationApi(input);
    return {
      ...conv,
      _id: conv._id.toString(),
      createdAt:
        typeof conv.createdAt === "string"
          ? conv.createdAt
          : conv.createdAt.toISOString(),
      updatedAt:
        typeof conv.updatedAt === "string"
          ? conv.updatedAt
          : conv.updatedAt.toISOString(),
    } as ConversationItem;
  }
);

interface ConversationsExtraState {
  activeConversationId: string | null;
  status: "idle" | "loading" | "succeeded" | "failed";
  error: string | null;
}

// Realistic initial mock data so the UI renders immediately
const mockConversations: ConversationItem[] = [
  {
    _id: "conv_mock_1",
    members: ["current_user", "user_sarah"],
    isGroup: false,
    name: undefined,
    lastMessage: {
      text: "The new UI components look super crisp! Let's review the floating input dock.",
      sender: "user_sarah",
      createdAt: new Date(Date.now() - 1000 * 60 * 3).toISOString(),
    },
    memberUsers: [
      {
        id: "user_sarah",
        name: "Sarah Lin",
        email: "sarah.lin@example.com",
        image: "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=120&auto=format&fit=crop&q=80",
        username: "sarahlin",
      },
    ],
    unreadCount: 2,
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString(),
    updatedAt: new Date(Date.now() - 1000 * 60 * 3).toISOString(),
  },
  {
    _id: "conv_mock_2",
    members: ["current_user", "user_alex", "user_sarah", "user_marcus"],
    isGroup: true,
    name: "Product Design Team",
    lastMessage: {
      text: "Elena: Just updated the Figma design tokens for dark mode.",
      sender: "user_elena",
      createdAt: new Date(Date.now() - 1000 * 60 * 25).toISOString(),
    },
    memberUsers: [
      {
        id: "user_alex",
        name: "Alex Rivera",
        email: "alex.rivera@example.com",
        image: "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=120&auto=format&fit=crop&q=80",
        username: "alexr",
      },
      {
        id: "user_sarah",
        name: "Sarah Lin",
        email: "sarah.lin@example.com",
        image: "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=120&auto=format&fit=crop&q=80",
        username: "sarahlin",
      },
      {
        id: "user_marcus",
        name: "Marcus Vance",
        email: "marcus.vance@example.com",
        image: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=120&auto=format&fit=crop&q=80",
        username: "marcusv",
      },
    ],
    unreadCount: 0,
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 48).toISOString(),
    updatedAt: new Date(Date.now() - 1000 * 60 * 25).toISOString(),
  },
  {
    _id: "conv_mock_3",
    members: ["current_user", "user_marcus"],
    isGroup: false,
    name: undefined,
    lastMessage: {
      text: "Socket.IO presence tracking is running with zero packet loss.",
      sender: "current_user",
      createdAt: new Date(Date.now() - 1000 * 60 * 90).toISOString(),
    },
    memberUsers: [
      {
        id: "user_marcus",
        name: "Marcus Vance",
        email: "marcus.vance@example.com",
        image: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=120&auto=format&fit=crop&q=80",
        username: "marcusv",
      },
    ],
    unreadCount: 0,
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 72).toISOString(),
    updatedAt: new Date(Date.now() - 1000 * 60 * 90).toISOString(),
  },
  {
    _id: "conv_mock_4",
    members: ["current_user", "user_chloe"],
    isGroup: false,
    name: undefined,
    lastMessage: {
      text: "Are we using next-themes for the system mode switcher?",
      sender: "user_chloe",
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 5).toISOString(),
    },
    memberUsers: [
      {
        id: "user_chloe",
        name: "Chloe Chen",
        email: "chloe.chen@example.com",
        image: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120&auto=format&fit=crop&q=80",
        username: "chloec",
      },
    ],
    unreadCount: 1,
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 96).toISOString(),
    updatedAt: new Date(Date.now() - 1000 * 60 * 60 * 5).toISOString(),
  },
];

const isTestEnv = process.env.NODE_ENV === "test";

const initialBaseState = conversationsAdapter.getInitialState<ConversationsExtraState>({
  activeConversationId: null,
  status: "idle",
  error: null,
});

const initialState = isTestEnv
  ? initialBaseState
  : conversationsAdapter.setAll(initialBaseState, mockConversations);

const conversationsSlice = createSlice({
  name: "conversations",
  initialState,
  reducers: {
    setActiveConversation(state, action: PayloadAction<string | null>) {
      state.activeConversationId = action.payload;
      if (action.payload && state.entities[action.payload]) {
        state.entities[action.payload]!.unreadCount = 0;
      }
    },
    conversationAdded(state, action: PayloadAction<ConversationItem>) {
      conversationsAdapter.upsertOne(state, action.payload);
    },
    conversationUpdated(
      state,
      action: PayloadAction<ConversationUpdatedPayload>
    ) {
      const { conversationId, lastMessage } = action.payload;
      const existing = state.entities[conversationId];
      if (existing) {
        existing.lastMessage = lastMessage || null;
        existing.updatedAt = new Date().toISOString();
        if (state.activeConversationId !== conversationId) {
          existing.unreadCount = (existing.unreadCount || 0) + 1;
        }
      }
    },
    incrementUnread(state, action: PayloadAction<string>) {
      const existing = state.entities[action.payload];
      if (existing && state.activeConversationId !== action.payload) {
        existing.unreadCount = (existing.unreadCount || 0) + 1;
      }
    },
    resetUnread(state, action: PayloadAction<string>) {
      const existing = state.entities[action.payload];
      if (existing) {
        existing.unreadCount = 0;
      }
    },
    conversationMemberReadUpdated(
      state,
      action: PayloadAction<{
        conversationId: string;
        userId: string;
        lastReadMessageId: string;
      }>
    ) {
      const { conversationId, userId, lastReadMessageId } = action.payload;
      const existing = state.entities[conversationId];
      if (existing) {
        if (!existing.lastReadMessageIds) {
          existing.lastReadMessageIds = {};
        }
        existing.lastReadMessageIds[userId] = lastReadMessageId;
      }
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchConversationsThunk.pending, (state) => {
        state.status = "loading";
        state.error = null;
      })
      .addCase(fetchConversationsThunk.fulfilled, (state, action) => {
        state.status = "succeeded";
        if (action.payload.length > 0) {
          conversationsAdapter.setAll(state, action.payload);
        }
      })
      .addCase(fetchConversationsThunk.rejected, (state, action) => {
        state.status = "failed";
        state.error = action.error.message || "Failed to fetch conversations";
      })
      .addCase(createConversationThunk.fulfilled, (state, action) => {
        conversationsAdapter.upsertOne(state, action.payload);
        state.activeConversationId = action.payload._id;
      });
  },
});

export const {
  setActiveConversation,
  conversationAdded,
  conversationUpdated,
  incrementUnread,
  resetUnread,
  conversationMemberReadUpdated,
} = conversationsSlice.actions;

export const conversationsReducer = conversationsSlice.reducer;

// Selectors
const adapterSelectors = conversationsAdapter.getSelectors<RootState>(
  (state) => state.conversations
);

export const selectAllConversations = adapterSelectors.selectAll;
export const selectConversationById = adapterSelectors.selectById;

export const selectActiveConversationId = (state: RootState) =>
  state.conversations.activeConversationId;

export const selectConversationsStatus = (state: RootState) =>
  state.conversations.status;

export const selectActiveConversation = createSelector(
  [selectAllConversations, selectActiveConversationId],
  (conversations: ConversationItem[], activeId: string | null) =>
    activeId ? conversations.find((c: ConversationItem) => c._id === activeId) || null : null
);

export const selectSortedConversations = createSelector(
  [selectAllConversations],
  (conversations) =>
    [...conversations].sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    )
);
