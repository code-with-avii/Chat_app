// src/features/messages/components/ConversationInfoPanel.tsx
"use client";

import * as React from "react";
import Image from "next/image";
import { X, Users, ImageIcon, ShieldCheck } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { OnlineDot } from "@/features/presence/components/OnlineDot";
import type { ConversationItem } from "@/features/conversations/conversationsSlice";
import type { UIMessage } from "@/features/messages/messagesSlice";
import { ImageLightbox } from "./ImageLightbox";

interface ConversationInfoPanelProps {
  conversation: ConversationItem;
  currentUserId: string;
  messages: UIMessage[];
  onClose: () => void;
}

export function ConversationInfoPanel({
  conversation,
  currentUserId,
  messages,
  onClose,
}: ConversationInfoPanelProps) {
  const [selectedImage, setSelectedImage] = React.useState<string | null>(null);

  const otherUser = !conversation.isGroup
    ? conversation.memberUsers?.find((u) => u.id !== currentUserId)
    : undefined;

  const displayName = conversation.isGroup
    ? conversation.name || "Group Conversation"
    : otherUser?.name || "Direct Message";

  const displayImage = conversation.isGroup ? null : otherUser?.image;

  // Extract shared media attachments from message history
  const mediaMessages = React.useMemo(
    () => messages.filter((m) => !!m.imageUrl),
    [messages]
  );

  return (
    <aside
      className="w-80 h-full border-l border-border bg-card shrink-0 flex flex-col z-20 animate-in slide-in-from-right duration-200"
      aria-label="Conversation Details"
    >
      {/* Header */}
      <div className="h-16 px-4 border-b border-border flex items-center justify-between shrink-0">
        <h3 className="text-sm font-semibold text-foreground">
          Conversation details
        </h3>
        <button
          type="button"
          onClick={onClose}
          className="size-8 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center cursor-pointer transition-colors"
          aria-label="Close details"
        >
          <X className="size-4" />
        </button>
      </div>

      <ScrollArea className="flex-1 p-4">
        <div className="space-y-6">
          {/* Profile Overview */}
          <div className="flex flex-col items-center text-center space-y-2 pt-2">
            <div className="relative">
              <Avatar className="size-20 rounded-2xl border-2 border-border shadow-xs">
                {displayImage && <AvatarImage src={displayImage} alt={displayName} />}
                <AvatarFallback className="bg-primary/10 text-primary font-bold text-xl rounded-2xl">
                  {conversation.isGroup ? (
                    <Users className="size-8 text-primary" />
                  ) : (
                    displayName[0]?.toUpperCase() || "U"
                  )}
                </AvatarFallback>
              </Avatar>
              {!conversation.isGroup && otherUser && (
                <OnlineDot
                  userId={otherUser.id}
                  className="absolute bottom-0 right-0 size-3.5 ring-2 ring-card"
                />
              )}
            </div>

            <div>
              <h4 className="text-base font-semibold text-foreground">
                {displayName}
              </h4>
              {!conversation.isGroup && otherUser?.email && (
                <p className="text-xs text-muted-foreground mt-0.5">
                  {otherUser.email}
                </p>
              )}
              {conversation.isGroup && (
                <p className="text-xs text-muted-foreground mt-0.5">
                  {conversation.members.length} members
                </p>
              )}
            </div>
          </div>

          {/* Group Members List */}
          {conversation.isGroup && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Members ({conversation.members.length})
                </span>
              </div>

              <div className="space-y-1.5">
                {conversation.memberUsers?.map((member) => {
                  const isInitiator = member.id === conversation.members[0];
                  const isSelf = member.id === currentUserId;

                  return (
                    <div
                      key={member.id}
                      className="flex items-center justify-between p-2 rounded-xl hover:bg-muted/60 transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="relative">
                          <Avatar className="size-8 rounded-lg">
                            {member.image && (
                              <AvatarImage src={member.image} alt={member.name} />
                            )}
                            <AvatarFallback className="bg-primary/10 text-primary text-xs font-medium rounded-lg">
                              {member.name[0]?.toUpperCase() || "U"}
                            </AvatarFallback>
                          </Avatar>
                          <OnlineDot
                            userId={member.id}
                            className="absolute -bottom-0.5 -right-0.5 size-2 ring-2 ring-card"
                          />
                        </div>

                        <div className="min-w-0">
                          <p className="text-xs font-medium text-foreground truncate">
                            {member.name} {isSelf && "(You)"}
                          </p>
                          <p className="text-[10px] text-muted-foreground truncate">
                            {member.email}
                          </p>
                        </div>
                      </div>

                      {isInitiator && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-primary font-semibold bg-primary/10 px-1.5 py-0.5 rounded-full">
                          <ShieldCheck className="size-3" />
                          Admin
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Shared Media Gallery */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Shared Media ({mediaMessages.length})
              </span>
            </div>

            {mediaMessages.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-border/80 text-center">
                <ImageIcon className="size-6 text-muted-foreground/50 mx-auto mb-1.5" />
                <p className="text-xs text-muted-foreground">No photos shared yet</p>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                {mediaMessages.slice(0, 9).map((msg) => (
                  <button
                    key={msg._id}
                    type="button"
                    onClick={() => msg.imageUrl && setSelectedImage(msg.imageUrl)}
                    className="relative aspect-square rounded-lg overflow-hidden bg-muted group focus:outline-none focus:ring-2 focus:ring-ring cursor-zoom-in"
                  >
                    {msg.imageUrl && (
                      <Image
                        src={msg.imageUrl}
                        alt="Shared media"
                        fill
                        className="object-cover transition-transform group-hover:scale-105"
                      />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </ScrollArea>

      {/* Lightbox for shared gallery images */}
      {selectedImage && (
        <ImageLightbox
          src={selectedImage}
          open={!!selectedImage}
          onOpenChange={(open) => !open && setSelectedImage(null)}
        />
      )}
    </aside>
  );
}
