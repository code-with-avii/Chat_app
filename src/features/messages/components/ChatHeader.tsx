// src/features/messages/components/ChatHeader.tsx
"use client";

import Link from "next/link";
import { ArrowLeft, Phone, Video, PanelRight, Users } from "lucide-react";
import { useAppSelector } from "@/store/hooks";
import { selectConversationById } from "@/features/conversations/conversationsSlice";
import { selectIsOnline, selectTypingUsers } from "@/features/presence/presenceSlice";
import { OnlineDot } from "@/features/presence/components/OnlineDot";
import { TypingIndicator } from "@/features/presence/components/TypingIndicator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface ChatHeaderProps {
  conversationId: string;
  currentUserId: string;
  isInfoPanelOpen?: boolean;
  onToggleInfoPanel?: () => void;
}

export function ChatHeader({
  conversationId,
  currentUserId,
  isInfoPanelOpen,
  onToggleInfoPanel,
}: ChatHeaderProps) {
  const conv = useAppSelector((state) =>
    selectConversationById(state, conversationId)
  );

  const otherUser = !conv?.isGroup
    ? conv?.memberUsers?.find((u) => u.id !== currentUserId)
    : undefined;

  const isOtherOnline = useAppSelector((state) =>
    otherUser ? selectIsOnline(state, otherUser.id) : false
  );

  const typingUsers = useAppSelector((state) =>
    selectTypingUsers(state, conversationId, currentUserId)
  );

  if (!conv) {
    return (
      <header className="h-16 border-b border-border px-4 flex items-center justify-between shrink-0 bg-card/80 backdrop-blur-xs" />
    );
  }

  const displayName = conv.isGroup
    ? conv.name || "Group Conversation"
    : otherUser?.name || "Direct Message";

  const displayImage = conv.isGroup ? null : otherUser?.image;
  const isTyping = typingUsers.length > 0;

  return (
    <header className="h-16 border-b border-border px-3 sm:px-4 flex items-center justify-between shrink-0 bg-card/90 backdrop-blur-xs z-10">
      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
        {/* Mobile back button: returns to conversation list on mobile */}
        <Link
          href="/chat"
          className="size-9 md:hidden shrink-0 -ml-1 inline-flex items-center justify-center rounded-xl hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
          aria-label="Back to messages"
        >
          <ArrowLeft className="size-5" />
        </Link>

        {/* Contact or Group Avatar */}
        <div className="relative shrink-0">
          <Avatar className="size-10 rounded-xl">
            {displayImage && (
              <AvatarImage src={displayImage} alt={displayName} />
            )}
            <AvatarFallback className="bg-primary/10 text-primary font-semibold text-sm rounded-xl">
              {conv.isGroup ? (
                <Users className="size-4.5" />
              ) : (
                displayName[0]?.toUpperCase() || "U"
              )}
            </AvatarFallback>
          </Avatar>

          {!conv.isGroup && otherUser && (
            <OnlineDot
              isOnline={isOtherOnline}
              className="absolute bottom-0 right-0 ring-2 ring-card"
            />
          )}
        </div>

        {/* Name and Presence/Typing status */}
        <div className="flex flex-col min-w-0">
          <h2 className="text-sm sm:text-base font-semibold text-foreground truncate leading-tight">
            {displayName}
          </h2>

          <div className="text-xs text-muted-foreground truncate flex items-center gap-1.5 mt-0.5">
            {isTyping ? (
              <TypingIndicator
                usernames={typingUsers.map((u) => u.username)}
                showText={true}
              />
            ) : conv.isGroup ? (
              `${conv.members.length} members`
            ) : isOtherOnline ? (
              <span className="text-[#1FB57A] font-medium flex items-center gap-1">
                <span className="size-1.5 rounded-full bg-[#1FB57A]" />
                Online
              </span>
            ) : (
              <span>Offline</span>
            )}
          </div>
        </div>
      </div>

      {/* Header Actions */}
      <div className="flex items-center gap-1 text-muted-foreground">
        <Button
          variant="ghost"
          size="icon"
          className="size-9 rounded-xl text-muted-foreground hover:text-foreground cursor-pointer"
          aria-label="Start voice call"
          disabled
        >
          <Phone className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-9 rounded-xl text-muted-foreground hover:text-foreground cursor-pointer"
          aria-label="Start video call"
          disabled
        >
          <Video className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={onToggleInfoPanel}
          className={cn(
            "size-9 rounded-xl text-muted-foreground hover:text-foreground cursor-pointer transition-colors",
            isInfoPanelOpen && "bg-muted text-foreground"
          )}
          aria-label="Toggle details panel"
          title="Conversation details"
        >
          <PanelRight className="size-4" />
        </Button>
      </div>
    </header>
  );
}
