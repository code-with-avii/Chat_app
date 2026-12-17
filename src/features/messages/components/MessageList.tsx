"use client";

import * as React from "react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import { ChevronDown, MessageSquare } from "lucide-react";
import {
  DEFAULT_VIRTUOSO_START_INDEX,
  type UIMessage,
} from "@/features/messages/messagesSlice";
import { useInfiniteMessages } from "../hooks/useInfiniteMessages";
import { useMarkRead } from "../hooks/useMarkRead";
import { MessageBubble } from "./MessageBubble";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

interface MessageListProps {
  conversationId: string;
  currentUserId: string;
  messages: UIMessage[];
  isInitialLoading: boolean;
  memberUsersMap: Record<string, { name: string; image?: string | null }>;
  isGroup?: boolean;
  memberCount?: number;
  onRetryMessage?: (message: UIMessage) => void;
  onReplyMessage?: (message: UIMessage) => void;
  onEditMessage?: (message: UIMessage) => void;
  onDeleteMessage?: (message: UIMessage, scope: "me" | "everyone") => void;
  onReactMessage?: (message: UIMessage, emoji: string) => void;
}

export function formatMessageDateLabel(date: Date): string {
  const now = new Date();
  const yesterday = new Date();
  yesterday.setDate(now.getDate() - 1);

  if (date.toDateString() === now.toDateString()) {
    return "Today";
  }
  if (date.toDateString() === yesterday.toDateString()) {
    return "Yesterday";
  }
  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: date.getFullYear() !== now.getFullYear() ? "numeric" : undefined,
  });
}

export function MessageList({
  conversationId,
  currentUserId,
  messages,
  isInitialLoading,
  memberUsersMap,
  isGroup = false,
  memberCount,
  onRetryMessage,
  onReplyMessage,
  onEditMessage,
  onDeleteMessage,
  onReactMessage,
}: MessageListProps) {
  const virtuosoRef = React.useRef<VirtuosoHandle>(null);
  const [showScrollBottomButton, setShowScrollBottomButton] =
    React.useState(false);

  const { isLoadingMore, hasMore, prependedCount, loadMore } =
    useInfiniteMessages({
      conversationId,
    });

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

  useMarkRead({
    conversationId,
    hasUnread: true,
    lastMessageId: latestServerMessageId,
  });

  const firstItemIndex = Math.max(
    0,
    DEFAULT_VIRTUOSO_START_INDEX - prependedCount
  );

  const scrollToBottom = React.useCallback((smooth = true) => {
    virtuosoRef.current?.scrollToIndex({
      index: "LAST",
      align: "end",
      behavior: smooth ? "smooth" : "auto",
    });
    setShowScrollBottomButton(false);
  }, []);

  if (isInitialLoading && messages.length === 0) {
    return (
      <div className="flex-1 p-4 space-y-4 overflow-hidden">
        {Array.from({ length: 7 }).map((_, i) => (
          <div
            key={i}
            className={`flex items-end gap-2 ${
              i % 2 === 0 ? "justify-start" : "justify-end"
            }`}
          >
            {i % 2 === 0 && <Skeleton className="size-7 rounded-full shrink-0" />}
            <Skeleton
              className={`h-10 rounded-2xl ${
                i % 2 === 0 ? "w-48 sm:w-64" : "w-36 sm:w-56"
              }`}
            />
          </div>
        ))}
      </div>
    );
  }

  if (messages.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-muted-foreground">
        <div className="size-12 rounded-2xl bg-muted/60 flex items-center justify-center mb-3">
          <MessageSquare className="size-6 opacity-40" />
        </div>
        <p className="text-sm font-medium">No messages yet</p>
        <p className="text-xs text-muted-foreground mt-1">
          Say hello to start the conversation!
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 relative min-h-0 overflow-hidden flex flex-col">
      <Virtuoso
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
        atBottomStateChange={(atBottom) => setShowScrollBottomButton(!atBottom)}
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
          Footer: () => <div className="h-2" />,
        }}
        itemContent={(index, message) => {
          const localIndex = index - firstItemIndex;
          const isOwn = message.sender === currentUserId;
          const prevMessage = messages[localIndex - 1];
          const nextMessage = messages[localIndex + 1];

          const msgDate = new Date(message.createdAt);
          const prevDate = prevMessage ? new Date(prevMessage.createdAt) : null;
          const showDateSeparator =
            !prevDate || msgDate.toDateString() !== prevDate.toDateString();
          const dateLabel = showDateSeparator
            ? formatMessageDateLabel(msgDate)
            : undefined;

          const isGrouped = Boolean(
            prevMessage &&
              prevMessage.sender === message.sender &&
              !showDateSeparator &&
              Math.abs(
                msgDate.getTime() - new Date(prevMessage.createdAt).getTime()
              ) <= 60_000
          );

          const isNextFromSameSender = Boolean(
            nextMessage &&
              nextMessage.sender === message.sender &&
              new Date(nextMessage.createdAt).toDateString() ===
                msgDate.toDateString() &&
              Math.abs(
                new Date(nextMessage.createdAt).getTime() - msgDate.getTime()
              ) <= 60_000
          );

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
              isGrouped={isGrouped}
              showDateSeparator={showDateSeparator}
              dateLabel={dateLabel}
              senderName={senderInfo?.name}
              senderImage={senderInfo?.image}
              isGroup={isGroup}
              memberCount={memberCount}
              memberUsersMap={memberUsersMap}
              currentUserId={currentUserId}
              replySenderName={replySenderName}
              onRetry={onRetryMessage}
              onReply={onReplyMessage}
              onEdit={onEditMessage}
              onDelete={onDeleteMessage}
              onReact={onReactMessage}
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
  );
}
