// src/features/conversations/components/ConversationItem.tsx
"use client";

import * as React from "react";
import Link from "next/link";
import { Users } from "lucide-react";
import { useAppSelector } from "@/store/hooks";
import {
  selectConversationById,
  type ConversationItem as ConversationItemType,
} from "@/features/conversations/conversationsSlice";
import { selectTypingUsers } from "@/features/presence/presenceSlice";
import { OnlineDot } from "@/features/presence/components/OnlineDot";
import { TypingIndicator } from "@/features/presence/components/TypingIndicator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { formatRelativeTime } from "@/lib/format-time";
import { cn } from "@/lib/utils";

interface ConversationItemProps {
  conversationId: string;
  currentUserId: string;
  isActive: boolean;
}

export const ConversationItem = React.memo(function ConversationItem({
  conversationId,
  currentUserId,
  isActive,
}: ConversationItemProps) {
  const conv = useAppSelector((state) =>
    selectConversationById(state, conversationId)
  ) as ConversationItemType | undefined;

  const typingUsers = useAppSelector((state) =>
    selectTypingUsers(state, conversationId, currentUserId)
  );

  if (!conv) return null;

  // For DMs, find the other member; for groups, use group name
  const otherUser = !conv.isGroup
    ? conv.memberUsers?.find((u) => u.id !== currentUserId)
    : undefined;

  const displayName = conv.isGroup
    ? conv.name || "Group Conversation"
    : otherUser?.name || "Direct Message";

  const displayImage = conv.isGroup ? null : otherUser?.image;

  const fallbackLetter = conv.isGroup
    ? conv.name?.[0]?.toUpperCase() || "G"
    : otherUser?.name?.[0]?.toUpperCase() || "U";

  const isTyping = typingUsers.length > 0;

  // Format last message preview
  const lastMsg = conv.lastMessage;
  const isSenderMe = lastMsg?.sender === currentUserId;
  const lastMessageText = isTyping ? null : lastMsg ? (
    <span className="truncate">
      {isSenderMe ? "You: " : conv.isGroup ? "" : ""}
      {lastMsg.text || (lastMsg.imageUrl ? "Sent an image" : "New message")}
    </span>
  ) : (
    <span className="italic text-muted-foreground/60">No messages yet</span>
  );

  const relativeTime = formatRelativeTime(lastMsg?.createdAt || conv.updatedAt);

  return (
    <Link
      href={`/chat/${conv._id}`}
      prefetch={true}
      className={cn(
        "group relative flex items-center gap-3 px-3 py-2.5 rounded-2xl transition-all select-none outline-none focus-visible:ring-2 focus-visible:ring-ring",
        isActive
          ? "bg-primary/10 text-foreground font-medium border border-primary/20 shadow-2xs"
          : "hover:bg-muted/70 text-muted-foreground hover:text-foreground"
      )}
      aria-current={isActive ? "page" : undefined}
    >
      <div className="relative shrink-0">
        <Avatar className="size-11 rounded-full border border-border/40">
          {displayImage && <AvatarImage src={displayImage} alt={displayName} />}
          <AvatarFallback className="bg-primary/10 text-primary font-semibold text-sm">
            {conv.isGroup ? <Users className="size-5 text-primary" /> : fallbackLetter}
          </AvatarFallback>
        </Avatar>

        {!conv.isGroup && otherUser && (
          <OnlineDot
            userId={otherUser.id}
            className="absolute bottom-0 right-0 size-3 ring-2 ring-surface"
          />
        )}
      </div>

      <div className="flex-1 min-w-0 flex flex-col justify-center">
        <div className="flex items-center justify-between gap-1 mb-0.5">
          <p
            className={cn(
              "text-sm truncate",
              conv.unreadCount > 0 ? "font-semibold text-foreground" : "font-medium text-foreground"
            )}
          >
            {displayName}
          </p>
          {relativeTime && (
            <span
              suppressHydrationWarning
              className={cn(
                "text-[11px] shrink-0 tabular-nums",
                conv.unreadCount > 0
                  ? "text-primary font-semibold"
                  : "text-muted-foreground"
              )}
            >
              {relativeTime}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          <div
            className={cn(
              "truncate",
              conv.unreadCount > 0
                ? "text-foreground font-medium"
                : "text-muted-foreground"
            )}
          >
            {isTyping ? (
              <TypingIndicator
                usernames={typingUsers.map((u) => u.username)}
                showText={true}
              />
            ) : (
              lastMessageText
            )}
          </div>

          {conv.unreadCount > 0 && (
            <span className="h-4.5 min-w-4.5 px-1.5 flex items-center justify-center rounded-full bg-[#2563EB] text-white text-[10px] font-bold shrink-0 shadow-xs animate-in zoom-in-50">
              {conv.unreadCount > 99 ? "99+" : conv.unreadCount}
            </span>
          )}
        </div>
      </div>
    </Link>
  );
});
