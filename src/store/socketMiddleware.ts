import { createAction, type Middleware } from "@reduxjs/toolkit";
import { socket } from "@/lib/socket";
import type { SendMessagePayload } from "@/types/socket-events";
import {
  messageReceived,
  messageSendSucceeded,
  messageSendFailed,
  messagesMarkedRead,
  fetchMessagesThunk,
} from "@/features/messages/messagesSlice";
import {
  conversationAdded,
  conversationUpdated,
  fetchConversationsThunk,
} from "@/features/conversations/conversationsSlice";
import {
  setOnlineSnapshot,
  userPresenceChanged,
  userTypingStarted,
  userTypingStopped,
  cleanupExpiredTyping,
} from "@/features/presence/presenceSlice";

// Socket Action Creators
export const socketConnect = createAction("socket/connect");
export const socketDisconnect = createAction("socket/disconnect");
export const socketSendMessage = createAction<SendMessagePayload>("socket/sendMessage");
export const socketMarkRead = createAction<{ conversationId: string }>("socket/markRead");
export const socketTypingStart = createAction<{ conversationId: string }>("socket/typingStart");
export const socketTypingStop = createAction<{ conversationId: string }>("socket/typingStop");
export const socketJoinConversation = createAction<{ conversationId: string }>("socket/joinConversation");

let isListenersBound = false;
let typingCleanupInterval: NodeJS.Timeout | null = null;

export const socketMiddleware: Middleware = (store) => {
  return (next) => (action: unknown) => {
    // 1. Connect socket
    if (socketConnect.match(action)) {
      if (!isListenersBound) {
        // Bind incoming socket event listeners
        socket.on("message:new", (message) => {
          store.dispatch(messageReceived(message));
          store.dispatch(
            conversationUpdated({
              conversationId: message.conversationId,
              lastMessage: {
                text: message.text,
                imageUrl: message.imageUrl,
                sender: message.sender,
                createdAt: message.createdAt,
              },
            })
          );
        });

        socket.on("message:read", (payload) => {
          store.dispatch(messagesMarkedRead(payload));
        });

        socket.on("typing:start", (payload) => {
          store.dispatch(userTypingStarted(payload));
        });

        socket.on("typing:stop", (payload) => {
          store.dispatch(userTypingStopped(payload));
        });

        socket.on("presence:snapshot", ({ onlineUserIds }) => {
          store.dispatch(setOnlineSnapshot(onlineUserIds));
        });

        socket.on("presence:update", (payload) => {
          store.dispatch(userPresenceChanged(payload));
        });

        socket.on("conversation:updated", (payload) => {
          store.dispatch(conversationUpdated(payload));
        });

        socket.on("conversation:new", (conversation) => {
          store.dispatch(conversationAdded(conversation));
        });

        socket.on("conversation:created", (conversation) => {
          store.dispatch(conversationAdded(conversation));
        });

        // Reconnection handler: refetch missed data since last timestamp
        socket.on("connect", () => {
          (store.dispatch as (a: unknown) => unknown)(fetchConversationsThunk());
          const state = store.getState() as {
            conversations: { activeConversationId: string | null };
          };
          const pathnameId =
            typeof window !== "undefined"
              ? window.location.pathname.match(/\/chat\/([^/]+)/)?.[1]
              : null;
          const activeConvId = pathnameId || state.conversations?.activeConversationId;
          if (activeConvId) {
            (store.dispatch as (a: unknown) => unknown)(
              fetchMessagesThunk({
                conversationId: activeConvId,
              })
            );
          }
        });

        // Periodic typing expiry sweeper (runs every second)
        if (!typingCleanupInterval) {
          typingCleanupInterval = setInterval(() => {
            store.dispatch(cleanupExpiredTyping(Date.now()));
          }, 1000);
        }

        isListenersBound = true;
      }

      if (!socket.connected) {
        socket.connect();
      }
    }

    // 2. Disconnect socket
    if (socketDisconnect.match(action)) {
      if (socket.connected) {
        socket.disconnect();
      }
      if (typingCleanupInterval) {
        clearInterval(typingCleanupInterval);
        typingCleanupInterval = null;
      }
    }

    // 3. Outgoing message send with acknowledge callback
    if (socketSendMessage.match(action)) {
      const payload = action.payload;

      socket.emit("message:send", payload, (response) => {
        if (response.success) {
          store.dispatch(
            messageSendSucceeded({
              tempId: response.tempId ?? payload.tempId ?? "",
              message: response.message,
            })
          );
        } else {
          store.dispatch(
            messageSendFailed({
              tempId: response.tempId ?? payload.tempId ?? "",
              error: response.error,
            })
          );
        }
      });
    }

    // 4. Outgoing read receipt
    if (socketMarkRead.match(action)) {
      socket.emit("message:read", action.payload);
    }

    // 5. Outgoing typing start
    if (socketTypingStart.match(action)) {
      socket.emit("typing:start", action.payload);
    }

    // 6. Outgoing typing stop
    if (socketTypingStop.match(action)) {
      socket.emit("typing:stop", action.payload);
    }

    // 7. Join conversation room dynamically
    if (socketJoinConversation.match(action)) {
      socket.emit("conversation:join", action.payload);
    }

    return next(action);
  };
};
