// src/features/messages/components/ChatThread.tsx
"use client";

import * as React from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import { ArrowLeft, ChevronDown, MessageSquare, Phone, Video, PanelRight, Users } from "lucide-react";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import {
  DEFAULT_VIRTUOSO_START_INDEX,
  selectMessagesForConversation,
  messageOptimisticAdded,
  messageRetryQueued,
  type UIMessage,
} from "@/features/messages/messagesSlice";
import {
  selectConversationById,
  selectActiveConversation,
  type ConversationItem,
} from "@/features/conversations/conversationsSlice";
import {
  selectIsOnline,
  selectTypingUsers,
} from "@/features/presence/presenceSlice";
import {
  socketDeleteMessage,
  socketEditMessage,
  socketReactMessage,
  socketSendMessage,
} from "@/store/socketMiddleware";
import { useTyping } from "../hooks/useTyping";
import { useMarkRead } from "../hooks/useMarkRead";
import { useInfiniteMessages } from "../hooks/useInfiniteMessages";
import { formatMessageDateLabel } from "./MessageList";
import { MessageBubble } from "./MessageBubble";
import { MessageInput } from "./MessageInput";
const ConversationInfoPanel = dynamic(
  () => import("./ConversationInfoPanel").then((mod) => mod.ConversationInfoPanel),
  { ssr: false, loading: () => null }
);
import { OnlineDot } from "@/features/presence/components/OnlineDot";
import { TypingIndicator } from "@/features/presence/components/TypingIndicator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { StartConversationButton } from "@/features/conversations/components/StartConversationButton";
import { cn } from "@/lib/utils";

interface ChatThreadProps {
  conversationId?: string | null;
  currentUserId: string;
}

function createClientMessageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `cli_${crypto.randomUUID()}`;
  }
  return `cli_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function ChatThread({
  conversationId: propConvId,
  currentUserId,
}: ChatThreadProps) {
  const dispatch = useAppDispatch();
  const [isInfoPanelOpen, setIsInfoPanelOpen] = React.useState(false);
  const [replyingTo, setReplyingTo] = React.useState<UIMessage | null>(null);
  const [editingMessage, setEditingMessage] = React.useState<UIMessage | null>(null);

  const activeFromStore = useAppSelector(selectActiveConversation);
  const activeConvId = propConvId || activeFromStore?._id || null;

  const conversation = useAppSelector((state) =>
    activeConvId ? selectConversationById(state, activeConvId) : null
  ) as ConversationItem | null;

  const messages = useAppSelector((state) =>
    activeConvId ? selectMessagesForConversation(state, activeConvId) : []
  );

  const otherUser = !conversation?.isGroup
    ? conversation?.memberUsers?.find((u) => u.id !== currentUserId)
    : undefined;

  const isOtherOnline = useAppSelector((state) =>
    otherUser ? selectIsOnline(state, otherUser.id) : false
  );

  const typingUsers = useAppSelector((state) =>
    activeConvId ? selectTypingUsers(state, activeConvId, currentUserId) : []
  );

  const isTyping = typingUsers.length > 0;

  const { handleTyping, stopTyping } = useTyping({
    conversationId: activeConvId || "",
  });

  const virtuosoRef = React.useRef<VirtuosoHandle>(null);
  const [showScrollBottomButton, setShowScrollBottomButton] = React.useState(false);

  const scrollToBottom = React.useCallback((smooth = true) => {
    virtuosoRef.current?.scrollToIndex({
      index: "LAST",
      align: "end",
      behavior: smooth ? "smooth" : "auto",
    });
    setShowScrollBottomButton(false);
  }, []);

  // Latest persisted server message ID in the open thread for read-receipt watermarks
  const latestServerMessageId = React.useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (
        m &&
        m.deliveryStatus !== "sending" &&
        m.deliveryStatus !== "failed" &&
        !m._id.startsWith("temp_") &&
        !m._id.startsWith("cli_") &&
        !m._id.startsWith("mock_")
      ) {
        return m._id;
      }
    }
    return undefined;
  }, [messages]);

  // Mark read hook
  useMarkRead({
    conversationId: activeConvId || "",
    hasUnread: !!conversation && (conversation.unreadCount || 0) > 0,
    lastMessageId: latestServerMessageId,
  });

  // Infinite messages cursor pagination
  const { isLoadingMore, hasMore, prependedCount, loadMore } = useInfiniteMessages({
    conversationId: activeConvId || "",
  });

  const firstItemIndex = Math.max(
    0,
    DEFAULT_VIRTUOSO_START_INDEX - prependedCount
  );

  // Map member user IDs to name/image
  const memberUsersMap = React.useMemo(() => {
    const map: Record<string, { name: string; image?: string | null }> = {};
    if (conversation?.memberUsers) {
      for (const u of conversation.memberUsers) {
        map[u.id] = { name: u.name, image: u.image };
      }
    }
    return map;
  }, [conversation]);

  const handleSendMessage = React.useCallback(
    ({ text, imageUrl }: { text?: string; imageUrl?: string }) => {
      if (!activeConvId) return;

      const clientMessageId = createClientMessageId();
      const replyToSnapshot = replyingTo
        ? {
            messageId: replyingTo._id,
            sender: replyingTo.sender,
            ...(replyingTo.text ? { text: replyingTo.text.slice(0, 200) } : {}),
            ...(replyingTo.imageUrl ? { imageUrl: replyingTo.imageUrl } : {}),
          }
        : undefined;

      const optimisticMsg: UIMessage = {
        _id: clientMessageId,
        tempId: clientMessageId,
        clientMessageId,
        conversationId: activeConvId,
        sender: currentUserId,
        text,
        imageUrl,
        ...(replyToSnapshot ? { replyTo: replyToSnapshot } : {}),
        reactions: [],
        deliveredTo: [currentUserId],
        readBy: [currentUserId],
        status: "sent",
        deliveryStatus: "sending",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      dispatch(messageOptimisticAdded(optimisticMsg));
      dispatch(
        socketSendMessage({
          tempId: clientMessageId,
          clientMessageId,
          conversationId: activeConvId,
          text,
          imageUrl,
          ...(replyingTo ? { replyToMessageId: replyingTo._id } : {}),
        })
      );
      setReplyingTo(null);
      setTimeout(() => scrollToBottom(true), 50);
    },
    [activeConvId, currentUserId, dispatch, replyingTo, scrollToBottom]
  );

  const handleRetryMessage = React.useCallback(
    (failedMessage: UIMessage) => {
      if (!activeConvId) return;
      const clientMessageId =
        failedMessage.clientMessageId ||
        failedMessage.tempId ||
        failedMessage._id;
      dispatch(messageRetryQueued({ tempId: clientMessageId }));
      dispatch(
        socketSendMessage({
          tempId: clientMessageId,
          clientMessageId,
          conversationId: activeConvId,
          text: failedMessage.text,
          imageUrl: failedMessage.imageUrl,
          ...(failedMessage.replyTo
            ? { replyToMessageId: failedMessage.replyTo.messageId }
            : {}),
        })
      );
    },
    [activeConvId, dispatch]
  );

  const handleStartReply = React.useCallback((message: UIMessage) => {
    setEditingMessage(null);
    setReplyingTo(message);
  }, []);

  const handleStartEdit = React.useCallback((message: UIMessage) => {
    setReplyingTo(null);
    setEditingMessage(message);
  }, []);

  const handleSaveEdit = React.useCallback(
    (messageId: string, newText: string) => {
      if (!activeConvId) return;
      dispatch(
        socketEditMessage({
          conversationId: activeConvId,
          messageId,
          text: newText,
        })
      );
      setEditingMessage(null);
    },
    [activeConvId, dispatch]
  );

  const handleDeleteMessage = React.useCallback(
    (message: UIMessage, scope: "me" | "everyone") => {
      if (!activeConvId) return;
      dispatch(
        socketDeleteMessage({
          conversationId: activeConvId,
          messageId: message._id,
          scope,
        })
      );
    },
    [activeConvId, dispatch]
  );

  const handleToggleReaction = React.useCallback(
    (message: UIMessage, emoji: string) => {
      if (!activeConvId) return;
      dispatch(
        socketReactMessage({
          conversationId: activeConvId,
          messageId: message._id,
          emoji,
        })
      );
    },
    [activeConvId, dispatch]
  );

  // 1. Empty State when no conversation is selected
  if (!activeConvId || !conversation) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-background h-full select-none">
        <div className="size-20 rounded-3xl bg-primary/10 text-primary flex items-center justify-center mb-6 shadow-sm animate-in fade-in-50 zoom-in-95 duration-200">
          <MessageSquare className="size-10" aria-hidden="true" />
        </div>
        <h2 className="text-2xl font-bold text-foreground tracking-tight">
          No conversation selected
        </h2>
        <p className="text-sm text-muted-foreground max-w-sm mt-2 leading-relaxed mb-6">
          Choose a conversation from the sidebar or click below to start a new chat.
        </p>
        <StartConversationButton currentUserId={currentUserId} />
      </div>
    );
  }

  const displayName = conversation.isGroup
    ? conversation.name || "Group Conversation"
    : otherUser?.name || "Direct Message";

  const displayImage = conversation.isGroup ? null : otherUser?.image;

  return (
    <div className="flex h-full w-full bg-background overflow-hidden relative">
      <div className="flex flex-col flex-1 min-w-0 h-full overflow-hidden relative">
        {/* 2. Chat Header (h-16) */}
        <header className="h-16 px-4 border-b border-border bg-surface/95 backdrop-blur-md flex items-center justify-between shrink-0 z-10 select-none">
          <div className="flex items-center gap-3 min-w-0">
            {/* Mobile back button */}
            <Link
              href="/chat"
              className="size-9 md:hidden shrink-0 -ml-1 inline-flex items-center justify-center rounded-xl hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
              aria-label="Back to messages"
            >
              <ArrowLeft className="size-5" />
            </Link>

            {/* 40px Avatar with live online status dot */}
            <div className="relative shrink-0">
              <Avatar className="size-10 rounded-full border border-border/50 shadow-2xs">
                {displayImage && (
                  <AvatarImage src={displayImage} alt={displayName} />
                )}
                <AvatarFallback className="bg-primary/10 text-primary font-semibold text-sm">
                  {conversation.isGroup ? (
                    <Users className="size-5 text-primary" />
                  ) : (
                    displayName[0]?.toUpperCase() || "U"
                  )}
                </AvatarFallback>
              </Avatar>

              {!conversation.isGroup && otherUser && (
                <OnlineDot
                  isOnline={isOtherOnline}
                  className="absolute bottom-0 right-0 size-3 ring-2 ring-surface"
                />
              )}
            </div>

            {/* Name and Real-Time Sub-Status */}
            <div className="flex flex-col min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-foreground truncate leading-tight">
                {displayName}
              </h2>

              <div className="text-xs text-muted-foreground truncate flex items-center gap-1.5 mt-0.5">
                {isTyping ? (
                  <span className="text-[#2563EB] font-medium flex items-center gap-1 animate-pulse">
                    <span className="size-1.5 rounded-full bg-[#2563EB]" />
                    Typing...
                  </span>
                ) : conversation.isGroup ? (
                  `${conversation.members.length} members`
                ) : isOtherOnline ? (
                  <span className="text-[var(--online)] font-medium flex items-center gap-1">
                    <span className="size-1.5 rounded-full bg-[var(--online)]" />
                    Online
                  </span>
                ) : (
                  <span>Offline</span>
                )}
              </div>
            </div>
          </div>

          {/* Right-aligned Phone, Video, and Info drawer buttons */}
          <div className="flex items-center gap-1 text-muted-foreground">
            <Button
              variant="ghost"
              size="icon"
              className="size-9 rounded-xl hover:text-foreground hover:bg-muted cursor-pointer transition-colors"
              aria-label="Start voice call"
              disabled
            >
              <Phone className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-9 rounded-xl hover:text-foreground hover:bg-muted cursor-pointer transition-colors"
              aria-label="Start video call"
              disabled
            >
              <Video className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setIsInfoPanelOpen((prev) => !prev)}
              className={cn(
                "size-9 rounded-xl hover:text-foreground hover:bg-muted cursor-pointer transition-colors",
                isInfoPanelOpen && "bg-muted text-foreground"
              )}
              aria-label="Toggle conversation details"
              title="Conversation details"
            >
              <PanelRight className="size-4" />
            </Button>
          </div>
        </header>

        {/* 3. Virtualized Message List (react-virtuoso) */}
        <div
          className="flex-1 relative min-h-0 overflow-hidden flex flex-col"
          aria-label="Message history"
        >
          <Virtuoso
            key={activeConvId}
            ref={virtuosoRef}
            className="flex-1 px-4 py-4 overscroll-contain select-text"
            data={messages}
            firstItemIndex={firstItemIndex}
            initialTopMostItemIndex={Math.max(0, messages.length - 1)}
            computeItemKey={(_index, message) => message.tempId || message._id}
            startReached={() => {
              if (hasMore && !isLoadingMore) {
                void loadMore();
              }
            }}
            atBottomStateChange={(atBottom) =>
              setShowScrollBottomButton(!atBottom)
            }
            atBottomThreshold={150}
            followOutput={(isAtBottom) => {
              const last = messages[messages.length - 1];
              if (last?.sender === currentUserId) return "smooth";
              return isAtBottom ? "smooth" : false;
            }}
            components={{
              Header: () =>
                isLoadingMore ? (
                  <div className="h-6 w-full flex items-center justify-center gap-1.5 text-xs text-muted-foreground py-2">
                    <span className="size-1.5 rounded-full bg-primary/70 animate-bounce" />
                    <span className="size-1.5 rounded-full bg-primary/70 animate-bounce [animation-delay:-0.15s]" />
                    <span className="size-1.5 rounded-full bg-primary/70 animate-bounce [animation-delay:-0.3s]" />
                  </div>
                ) : (
                  <div className="h-2" />
                ),
              Footer: () =>
                isTyping ? (
                  <div className="flex items-end gap-2 mt-2 mb-1">
                    <div className="size-8 shrink-0">
                      <Avatar className="size-8 rounded-full border border-border/40">
                        <AvatarFallback className="text-[10px] font-semibold bg-primary/10 text-primary">
                          {typingUsers[0]?.username?.[0]?.toUpperCase() || "T"}
                        </AvatarFallback>
                      </Avatar>
                    </div>

                    <div className="px-4 py-3 bg-[var(--bubble-incoming)] border border-border/60 rounded-2xl rounded-bl-xs shadow-2xs">
                      <TypingIndicator
                        usernames={typingUsers.map((u) => u.username)}
                        showText={false}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="h-2" />
                ),
            }}
            itemContent={(index, message) => {
              const localIndex = index - firstItemIndex;
              const isOwn = message.sender === currentUserId;
              const prevMessage = messages[localIndex - 1];
              const nextMessage = messages[localIndex + 1];

              const msgDate = new Date(message.createdAt);
              const prevDate = prevMessage
                ? new Date(prevMessage.createdAt)
                : null;
              const isDifferentDay =
                !prevDate || msgDate.toDateString() !== prevDate.toDateString();

              const dateLabel = isDifferentDay
                ? formatMessageDateLabel(msgDate)
                : undefined;

              const isConsecutiveFromSameSender =
                prevMessage &&
                prevMessage.sender === message.sender &&
                !isDifferentDay &&
                Math.abs(
                  msgDate.getTime() - new Date(prevMessage.createdAt).getTime()
                ) <= 60000;

              const isNextFromSameSender =
                nextMessage &&
                nextMessage.sender === message.sender &&
                new Date(nextMessage.createdAt).toDateString() ===
                  msgDate.toDateString() &&
                Math.abs(
                  new Date(nextMessage.createdAt).getTime() - msgDate.getTime()
                ) <= 60000;

              const showAvatar = !isOwn && !isNextFromSameSender;

              const senderInfo = memberUsersMap[message.sender];
              const replySenderName = message.replyTo
                ? message.replyTo.sender === currentUserId
                  ? "You"
                  : memberUsersMap[message.replyTo.sender]?.name || "Member"
                : undefined;

              return (
                <MessageBubble
                  message={message}
                  isOwn={isOwn}
                  showAvatar={showAvatar}
                  isGrouped={Boolean(isConsecutiveFromSameSender)}
                  showDateSeparator={isDifferentDay}
                  dateLabel={dateLabel}
                  senderName={senderInfo?.name}
                  senderImage={senderInfo?.image}
                  isGroup={conversation.isGroup}
                  memberCount={conversation.members.length}
                  memberUsersMap={memberUsersMap}
                  currentUserId={currentUserId}
                  replySenderName={replySenderName}
                  onRetry={handleRetryMessage}
                  onReply={handleStartReply}
                  onEdit={handleStartEdit}
                  onDelete={handleDeleteMessage}
                  onReact={handleToggleReaction}
                />
              );
            }}
          />

          {showScrollBottomButton && (
            <Button
              type="button"
              size="icon"
              variant="secondary"
              onClick={() => scrollToBottom(true)}
              className="absolute bottom-4 right-5 size-9 rounded-full shadow-lg border border-border bg-surface/95 hover:bg-muted z-20 cursor-pointer"
              aria-label="Scroll to latest messages"
            >
              <ChevronDown className="size-4" />
            </Button>
          )}
        </div>

        {/* 4. Floating Input Dock */}
        <MessageInput
          key={editingMessage ? `edit-${editingMessage._id}` : "compose"}
          onSendMessage={handleSendMessage}
          onTyping={handleTyping}
          onStopTyping={stopTyping}
          replyingTo={
            replyingTo
              ? {
                  messageId: replyingTo._id,
                  senderName:
                    replyingTo.sender === currentUserId
                      ? "You"
                      : memberUsersMap[replyingTo.sender]?.name || "Member",
                  text: replyingTo.text,
                  imageUrl: replyingTo.imageUrl,
                }
              : null
          }
          onCancelReply={() => setReplyingTo(null)}
          editingMessage={
            editingMessage
              ? {
                  messageId: editingMessage._id,
                  text: editingMessage.text || "",
                }
              : null
          }
          onCancelEdit={() => setEditingMessage(null)}
          onSaveEdit={handleSaveEdit}
        />
      </div>

      {/* Slide-over Conversation Info Drawer */}
      {isInfoPanelOpen && conversation && (
        <ConversationInfoPanel
          conversation={conversation}
          currentUserId={currentUserId}
          messages={messages}
          onClose={() => setIsInfoPanelOpen(false)}
        />
      )}
    </div>
  );
}
