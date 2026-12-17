import { createAction, type Middleware } from "@reduxjs/toolkit";
import { toast } from "sonner";
import { socket } from "@/lib/socket";
import type {
  DeleteMessagePayload,
  EditMessagePayload,
  ReactMessagePayload,
  SendMessagePayload,
} from "@/types/socket-events";
import {
  messageReceived,
  messageSendSucceeded,
  messageSendFailed,
  messagesDelivered,
  messagesMarkedRead,
  messagesResynced,
  messageEdited,
  messageDeleted,
  messageReacted,
  fetchMessagesThunk,
  selectLastSeenMessageId,
} from "@/features/messages/messagesSlice";
import type { RootState } from "@/store";
import {
  conversationAdded,
  conversationUpdated,
  conversationMemberReadUpdated,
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
export const socketConnect = createAction<{ userId?: string } | undefined>("socket/connect");
export const socketDisconnect = createAction("socket/disconnect");
export const socketSendMessage = createAction<SendMessagePayload>("socket/sendMessage");
export const socketEditMessage = createAction<EditMessagePayload>("socket/editMessage");
export const socketDeleteMessage = createAction<DeleteMessagePayload>("socket/deleteMessage");
export const socketReactMessage = createAction<ReactMessagePayload>("socket/reactMessage");
export const socketMarkRead = createAction<{
  conversationId: string;
  lastReadMessageId?: string;
}>("socket/markRead");
export const socketTypingStart = createAction<{ conversationId: string }>("socket/typingStart");
export const socketTypingStop = createAction<{ conversationId: string }>("socket/typingStop");
export const socketJoinConversation = createAction<{ conversationId: string }>("socket/joinConversation");

let isListenersBound = false;
let hasConnectedOnce = false;
let activeUserId: string | null = null;
let typingCleanupInterval: NodeJS.Timeout | null = null;

export const socketMiddleware: Middleware = (store) => {
  return (next) => (action: unknown) => {
    // 1. Connect socket
    if (socketConnect.match(action)) {
      if (action.payload?.userId) {
        activeUserId = action.payload.userId;
      }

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

          // Acknowledge delivery back to server when received by a recipient
          if (activeUserId && message.sender !== activeUserId) {
            socket.emit("message:delivered", {
              conversationId: message.conversationId,
              messageIds: [message._id],
            });
          }
        });

        socket.on("message:delivered", (payload) => {
          store.dispatch(messagesDelivered(payload));
        });

        socket.on("message:read", (payload) => {
          store.dispatch(messagesMarkedRead(payload));
          if (payload.lastReadMessageId) {
            store.dispatch(
              conversationMemberReadUpdated({
                conversationId: payload.conversationId,
                userId: payload.userId,
                lastReadMessageId: payload.lastReadMessageId,
              })
            );
          }
        });

        socket.on("message:edited", (payload) => {
          store.dispatch(messageEdited(payload));
        });

        socket.on("message:deleted", (payload) => {
          store.dispatch(messageDeleted(payload));
        });

        socket.on("message:reacted", (payload) => {
          store.dispatch(messageReacted(payload));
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

        socket.on("messages:resynced", ({ results }) => {
          store.dispatch(messagesResynced(results));
        });

        // Connection / reconnection handler: resync missed messages using last seen message ID per active conversation
        socket.on("connect", () => {
          (store.dispatch as (a: unknown) => unknown)(fetchConversationsThunk());
          const state = store.getState() as RootState;
          const pathnameId =
            typeof window !== "undefined"
              ? window.location.pathname.match(/\/chat\/([^/]+)/)?.[1]
              : null;
          const activeConvId = pathnameId || state.conversations?.activeConversationId;

          const activeConvIds = new Set<string>();
          if (activeConvId && !activeConvId.startsWith("conv_mock_")) {
            activeConvIds.add(activeConvId);
          }
          for (const convId of Object.keys(state.messages?.conversationsMeta || {})) {
            if (!convId.startsWith("conv_mock_")) {
              activeConvIds.add(convId);
            }
          }

          if (hasConnectedOnce && activeConvIds.size > 0) {
            const resyncTargets = Array.from(activeConvIds).map((conversationId) => ({
              conversationId,
              lastMessageId: selectLastSeenMessageId(state, conversationId),
            }));

            socket.emit(
              "messages:resync",
              { conversations: resyncTargets },
              (response) => {
                if (response?.success) {
                  store.dispatch(messagesResynced(response.results));
                  for (const item of response.results) {
                    const latest = item.messages[item.messages.length - 1];
                    if (latest) {
                      store.dispatch(
                        conversationUpdated({
                          conversationId: item.conversationId,
                          lastMessage: {
                            text: latest.text,
                            imageUrl: latest.imageUrl,
                            sender: latest.sender,
                            createdAt: latest.createdAt,
                          },
                        })
                      );
                    }
                    if (activeUserId) {
                      const incomingIds = item.messages
                        .filter((m) => m.sender !== activeUserId)
                        .map((m) => m._id);
                      if (incomingIds.length > 0) {
                        socket.emit("message:delivered", {
                          conversationId: item.conversationId,
                          messageIds: incomingIds,
                        });
                      }
                    }
                  }
                } else if (activeConvId) {
                  (store.dispatch as (a: unknown) => unknown)(
                    fetchMessagesThunk({ conversationId: activeConvId })
                  );
                }
              }
            );
          } else if (activeConvId) {
            (store.dispatch as (a: unknown) => unknown)(
              fetchMessagesThunk({
                conversationId: activeConvId,
              })
            );
          }

          hasConnectedOnce = true;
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
      hasConnectedOnce = false;
      activeUserId = null;
      if (socket.connected) {
        socket.disconnect();
      }
      if (typingCleanupInterval) {
        clearInterval(typingCleanupInterval);
        typingCleanupInterval = null;
      }
    }

    // 3. Outgoing message send with acknowledge callback & timeout
    if (socketSendMessage.match(action)) {
      const payload = action.payload;
      const clientMessageId =
        payload.clientMessageId || payload.tempId || payload.clientId || "";

      if (!socket.connected) {
        store.dispatch(
          messageSendFailed({
            tempId: clientMessageId,
            error: "Not connected. Click to retry.",
          })
        );
        return next(action);
      }

      const sendPayload: SendMessagePayload = {
        ...payload,
        tempId: clientMessageId,
        clientMessageId,
      };

      let settled = false;
      const ackTimeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        store.dispatch(
          messageSendFailed({
            tempId: clientMessageId,
            error: "Message timed out. Click to retry.",
          })
        );
      }, 10_000);

      socket.emit("message:send", sendPayload, (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(ackTimeout);

        if (response.success) {
          store.dispatch(
            messageSendSucceeded({
              tempId:
                response.clientMessageId ??
                response.tempId ??
                clientMessageId,
              message: response.message,
            })
          );
        } else {
          store.dispatch(
            messageSendFailed({
              tempId:
                response.clientMessageId ??
                response.tempId ??
                clientMessageId,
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

    // 8. Edit message
    if (socketEditMessage.match(action)) {
      if (!socket.connected) {
        toast.error("Disconnected. Unable to edit message.");
        return next(action);
      }
      socket.emit("message:edit", action.payload, (response) => {
        if (!response?.success) {
          toast.error(response?.error || "Failed to edit message");
        }
      });
    }

    // 9. Delete message ("me" or "everyone")
    if (socketDeleteMessage.match(action)) {
      if (!socket.connected) {
        toast.error("Disconnected. Unable to delete message.");
        return next(action);
      }
      socket.emit("message:delete", action.payload, (response) => {
        if (!response?.success) {
          toast.error(response?.error || "Failed to delete message");
        }
      });
    }

    // 10. Toggle emoji reaction
    if (socketReactMessage.match(action)) {
      if (!socket.connected) {
        toast.error("Disconnected. Unable to react to message.");
        return next(action);
      }
      socket.emit("message:react", action.payload, (response) => {
        if (!response?.success) {
          toast.error(response?.error || "Failed to update reaction");
        }
      });
    }

    return next(action);
  };
};
