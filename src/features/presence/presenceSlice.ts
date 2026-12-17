import {
  createSlice,
  createSelector,
  type PayloadAction,
} from "@reduxjs/toolkit";
import type { RootState } from "@/store";
import type {
  PresenceUpdatePayload,
  TypingPayload,
} from "@/types/socket-events";

export interface TypingUser {
  userId: string;
  username: string;
  expiresAt: number;
}

interface PresenceState {
  onlineUserIds: string[];
  // conversationId -> Array of active typing users
  typingMap: Record<string, TypingUser[]>;
}

const initialState: PresenceState = {
  onlineUserIds: ["user_sarah", "user_marcus", "user_chloe"],
  typingMap: {
    conv_mock_1: [
      {
        userId: "user_sarah",
        username: "Sarah",
        expiresAt: Date.now() + 1000 * 60 * 60,
      },
    ],
  },
};

const presenceSlice = createSlice({
  name: "presence",
  initialState,
  reducers: {
    setOnlineSnapshot(state, action: PayloadAction<string[]>) {
      state.onlineUserIds = Array.from(new Set(action.payload));
    },
    userPresenceChanged(state, action: PayloadAction<PresenceUpdatePayload>) {
      const { userId, status } = action.payload;
      if (status === "online") {
        if (!state.onlineUserIds.includes(userId)) {
          state.onlineUserIds.push(userId);
        }
      } else {
        state.onlineUserIds = state.onlineUserIds.filter((id) => id !== userId);
      }
    },
    userTypingStarted(state, action: PayloadAction<TypingPayload>) {
      const { conversationId, userId, username } = action.payload;
      const list = state.typingMap[conversationId] || [];
      const expiresAt = Date.now() + 3000; // 3-second auto-expiry

      const existingIndex = list.findIndex((u) => u.userId === userId);
      if (existingIndex >= 0) {
        list[existingIndex]!.expiresAt = expiresAt;
      } else {
        list.push({
          userId,
          username: username || "Someone",
          expiresAt,
        });
      }
      state.typingMap[conversationId] = list;
    },
    userTypingStopped(
      state,
      action: PayloadAction<{ conversationId: string; userId: string }>
    ) {
      const { conversationId, userId } = action.payload;
      const list = state.typingMap[conversationId];
      if (list) {
        state.typingMap[conversationId] = list.filter(
          (u) => u.userId !== userId
        );
      }
    },
    cleanupExpiredTyping(state, action: PayloadAction<number>) {
      const now = action.payload;
      for (const convId of Object.keys(state.typingMap)) {
        state.typingMap[convId] = (state.typingMap[convId] || []).filter(
          (u) => u.expiresAt > now
        );
      }
    },
  },
});

export const {
  setOnlineSnapshot,
  userPresenceChanged,
  userTypingStarted,
  userTypingStopped,
  cleanupExpiredTyping,
} = presenceSlice.actions;

export const presenceReducer = presenceSlice.reducer;

// Selectors
export const selectOnlineUserIds = (state: RootState) =>
  state.presence.onlineUserIds;

export const selectTypingMap = (state: RootState) => state.presence.typingMap;

export const selectIsOnline = createSelector(
  [selectOnlineUserIds, (state: RootState, userId: string) => userId],
  (onlineIds, userId) => onlineIds.includes(userId)
);

export const selectTypingUsers = createSelector(
  [
    selectTypingMap,
    (state: RootState, convId: string) => convId,
    (state: RootState, convId: string, currentUserId?: string) => currentUserId,
  ],
  (typingMap: Record<string, TypingUser[]>, convId: string, currentUserId?: string) =>
    (typingMap[convId] || []).filter((u: TypingUser) => u.userId !== currentUserId)
);
