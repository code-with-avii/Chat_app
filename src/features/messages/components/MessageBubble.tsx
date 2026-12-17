// src/features/messages/components/MessageBubble.tsx
"use client";

import * as React from "react";
import Image from "next/image";
import dynamic from "next/dynamic";
import {
  AlertCircle,
  Check,
  CheckCheck,
  Clock,
  MoreHorizontal,
  Pencil,
  Reply,
  SmilePlus,
  Trash2,
} from "lucide-react";
import type { UIMessage } from "@/features/messages/messagesSlice";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  getOptimizedImageUrl,
  getBlurPlaceholderUrl,
} from "@/lib/cloudinary-url";
import { formatTime } from "@/lib/format-time";
import { cn } from "@/lib/utils";

const ImageLightbox = dynamic(
  () => import("./ImageLightbox").then((mod) => mod.ImageLightbox),
  { ssr: false, loading: () => null }
);

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🔥"];

interface MessageBubbleProps {
  message: UIMessage;
  isOwn: boolean;
  showAvatar: boolean;
  isGrouped?: boolean;
  showDateSeparator?: boolean;
  dateLabel?: string;
  senderName?: string;
  senderImage?: string | null;
  isGroup?: boolean;
  memberCount?: number;
  memberUsersMap?: Record<string, { name: string; image?: string | null }>;
  currentUserId?: string;
  replySenderName?: string;
  onRetry?: (message: UIMessage) => void;
  onReply?: (message: UIMessage) => void;
  onEdit?: (message: UIMessage) => void;
  onDelete?: (message: UIMessage, scope: "me" | "everyone") => void;
  onReact?: (message: UIMessage, emoji: string) => void;
}

export const MessageBubble = React.memo(function MessageBubble({
  message,
  isOwn,
  showAvatar,
  isGrouped = false,
  showDateSeparator,
  dateLabel,
  senderName,
  senderImage,
  isGroup = false,
  memberCount,
  memberUsersMap,
  currentUserId,
  replySenderName,
  onRetry,
  onReply,
  onEdit,
  onDelete,
  onReact,
}: MessageBubbleProps) {
  const [lightboxOpen, setLightboxOpen] = React.useState(false);
  const [showReactionPicker, setShowReactionPicker] = React.useState(false);

  const createdAtDate = new Date(message.createdAt);
  const timeString = isNaN(createdAtDate.getTime())
    ? ""
    : formatTime(createdAtDate);

  const isFailed = message.deliveryStatus === "failed";
  const isSending = message.deliveryStatus === "sending";
  const isDeletedForAll = Boolean(message.deletedForEveryoneAt);
  const canInteract =
    !isSending &&
    !isFailed &&
    !message._id.startsWith("temp_") &&
    !message._id.startsWith("cli_") &&
    !message._id.startsWith("mock_");

  // Optimized image thumbnail & blur placeholder
  const thumbnailUrl =
    !isDeletedForAll && message.imageUrl
      ? getOptimizedImageUrl(message.imageUrl, { width: 600, quality: "auto" })
      : undefined;

  const blurUrl =
    !isDeletedForAll && message.imageUrl
      ? getBlurPlaceholderUrl(message.imageUrl)
      : undefined;

  const reactions = !isDeletedForAll ? message.reactions || [] : [];

  return (
    <div className="w-full flex flex-col">
      {/* Centered Date Divider Pill */}
      {showDateSeparator && dateLabel && (
        <div className="flex items-center justify-center my-5">
          <span
            suppressHydrationWarning
            className="text-[11px] font-semibold text-muted-foreground bg-muted/80 backdrop-blur-xs px-3.5 py-1 rounded-full shadow-2xs border border-border/50 select-none"
          >
            {dateLabel}
          </span>
        </div>
      )}

      {/* Message Row with Grouping (mt-1 if grouped, mt-3.5 otherwise) */}
      <div
        className={cn(
          "flex items-end gap-2 group",
          isGrouped ? "mt-1" : "mt-3.5",
          isOwn ? "justify-end" : "justify-start"
        )}
      >
        {/* Other User Avatar (shown only on last message in consecutive group) */}
        {!isOwn && (
          <div className="size-8 shrink-0 mb-0.5">
            {showAvatar ? (
              <Avatar className="size-8 rounded-full border border-border/40">
                {senderImage && (
                  <AvatarImage src={senderImage} alt={senderName || "User"} />
                )}
                <AvatarFallback className="text-[10px] font-semibold bg-primary/10 text-primary">
                  {senderName?.[0]?.toUpperCase() || "U"}
                </AvatarFallback>
              </Avatar>
            ) : null}
          </div>
        )}

        <div
          className={cn(
            "flex flex-col max-w-[85%] sm:max-w-[70%]",
            isOwn ? "items-end" : "items-start"
          )}
        >
          {/* Sender Name in group chats (only for first message of group) */}
          {!isOwn && !isGrouped && senderName && (
            <span className="text-[11px] text-muted-foreground font-medium px-2.5 mb-1">
              {senderName}
            </span>
          )}

          {/* Asymmetric Bubble + Hover Action Bar */}
          <div
            className={cn(
              "flex items-center gap-1.5 relative",
              isOwn ? "flex-row-reverse" : "flex-row"
            )}
          >
            <div
              className={cn(
                "px-4 py-2.5 text-sm leading-relaxed shadow-2xs transition-all relative break-words",
                isOwn
                  ? "bg-[#2563EB] text-white rounded-2xl rounded-br-xs"
                  : "bg-[var(--bubble-incoming)] text-foreground border border-border/60 rounded-2xl rounded-bl-xs",
                isDeletedForAll &&
                  "bg-muted/70 text-muted-foreground border border-border/50 italic",
                isFailed &&
                  "border border-destructive/60 bg-destructive/10 text-foreground"
              )}
            >
              {/* Quoted Reply Preview */}
              {!isDeletedForAll && message.replyTo && (
                <div
                  className={cn(
                    "mb-2 rounded-lg border-l-2 px-2.5 py-1 text-xs",
                    isOwn
                      ? "border-white/70 bg-white/10 text-white/90"
                      : "border-[#2563EB] bg-muted/70 text-foreground/80"
                  )}
                >
                  <p className="font-semibold truncate">
                    {replySenderName || "Member"}
                  </p>
                  <p className="truncate opacity-85">
                    {message.replyTo.text ||
                      (message.replyTo.imageUrl ? "Photo" : "Message")}
                  </p>
                </div>
              )}

              {isDeletedForAll ? (
                <p className="text-xs sm:text-sm italic">This message was deleted</p>
              ) : (
                <>
                  {/* Click-to-open Image Attachment */}
                  {thumbnailUrl && (
                    <>
                      <button
                        type="button"
                        onClick={() => setLightboxOpen(true)}
                        className="relative block w-full max-w-xs overflow-hidden rounded-xl mb-2 bg-black/10 focus:outline-none focus:ring-2 focus:ring-ring cursor-zoom-in group/img"
                        aria-label="View full image"
                      >
                        <Image
                          src={thumbnailUrl}
                          alt="Shared media attachment"
                          width={400}
                          height={280}
                          placeholder={blurUrl ? "blur" : "empty"}
                          blurDataURL={blurUrl}
                          className="rounded-xl object-cover max-h-72 w-auto transition-transform duration-200 group-hover/img:scale-[1.01]"
                        />
                      </button>

                      {/* Lightbox Dialog */}
                      {message.imageUrl && lightboxOpen && (
                        <ImageLightbox
                          src={message.imageUrl}
                          open={lightboxOpen}
                          onOpenChange={setLightboxOpen}
                        />
                      )}
                    </>
                  )}

                  {/* Text Content */}
                  {message.text && (
                    <p className="whitespace-pre-wrap leading-relaxed">
                      {message.text}
                    </p>
                  )}
                </>
              )}

              {/* Status & Bottom-Right Timestamp inside bubbles */}
              <div
                className={cn(
                  "flex items-center justify-end gap-1.5 text-[10px] mt-1 select-none tabular-nums",
                  isDeletedForAll
                    ? "text-muted-foreground"
                    : isOwn
                    ? "text-white/80"
                    : "text-muted-foreground"
                )}
              >
                {!isDeletedForAll && message.editedAt && (
                  <span className="italic opacity-80">edited</span>
                )}
                <span suppressHydrationWarning>{timeString}</span>

                {isOwn && !isDeletedForAll && (
                <span className="inline-flex items-center gap-1">
                  {isSending ? (
                    <span title="Sending">
                      <Clock className="size-3 animate-pulse opacity-70" />
                    </span>
                  ) : isFailed ? (
                    <span className="text-white bg-destructive/80 px-1 rounded text-[9px] font-bold">
                      Failed
                    </span>
                  ) : isGroup ? (
                    (() => {
                      const readerIds = (message.readBy || []).filter(
                        (id) => id !== message.sender
                      );
                      const totalRecipients = Math.max(0, (memberCount ?? 1) - 1);
                      const readerNames = readerIds
                        .map((id) => memberUsersMap?.[id]?.name || "Member")
                        .join(", ");

                      if (
                        message.status === "read" ||
                        (totalRecipients > 0 && readerIds.length >= totalRecipients)
                      ) {
                        return (
                          <span
                            title={
                              readerNames
                                ? `Read by everyone (${readerNames})`
                                : "Read by everyone"
                            }
                            className="inline-flex items-center gap-0.5"
                          >
                            <CheckCheck className="size-3.5 text-[#38BDF8]" />
                          </span>
                        );
                      }

                      if (readerIds.length > 0) {
                        return (
                          <span
                            title={`Read by ${readerNames}`}
                            className="inline-flex items-center gap-0.5 text-[10px]"
                          >
                            <CheckCheck className="size-3.5 text-[#38BDF8]" />
                            <span>{readerIds.length}</span>
                          </span>
                        );
                      }

                      if (message.status === "delivered") {
                        return (
                          <span title="Delivered">
                            <CheckCheck className="size-3.5 opacity-80" />
                          </span>
                        );
                      }

                      return (
                        <span title="Sent">
                          <Check className="size-3.5 opacity-80" />
                        </span>
                      );
                    })()
                  ) : message.status === "read" ? (
                    <span title="Read">
                      <CheckCheck className="size-3.5 text-[#38BDF8]" />
                    </span>
                  ) : message.status === "delivered" ? (
                    <span title="Delivered">
                      <CheckCheck className="size-3.5 opacity-80" />
                    </span>
                  ) : (
                    <span title="Sent">
                      <Check className="size-3.5 opacity-80" />
                    </span>
                  )}
                </span>
              )}
            </div>
          </div>

            {/* Message Actions (React, Reply, Edit, Delete) */}
            {canInteract && (onReact || onReply || onEdit || onDelete) && (
              <div
                className={cn(
                  "flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0 relative",
                  showReactionPicker && "opacity-100"
                )}
              >
                {!isDeletedForAll && onReact && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowReactionPicker((prev) => !prev)}
                      className="size-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                      aria-label="Add reaction"
                      title="React"
                    >
                      <SmilePlus className="size-3.5" />
                    </button>

                    {showReactionPicker && (
                      <div
                        className={cn(
                          "absolute bottom-8 z-30 flex items-center gap-1 rounded-full border border-border bg-popover px-2 py-1 shadow-lg",
                          isOwn ? "right-0" : "left-0"
                        )}
                      >
                        {QUICK_REACTIONS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => {
                              onReact(message, emoji);
                              setShowReactionPicker(false);
                            }}
                            className="size-6 rounded-full hover:bg-muted flex items-center justify-center text-sm transition-transform hover:scale-115 cursor-pointer"
                            aria-label={`React with ${emoji}`}
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {!isDeletedForAll && onReply && (
                  <button
                    type="button"
                    onClick={() => onReply(message)}
                    className="size-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                    aria-label="Reply to message"
                    title="Reply"
                  >
                    <Reply className="size-3.5" />
                  </button>
                )}

                {(onEdit || onDelete || (!isDeletedForAll && onReply)) && (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      className="size-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer outline-none"
                      aria-label="Message actions"
                    >
                      <MoreHorizontal className="size-3.5" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align={isOwn ? "end" : "start"}
                      className="w-44"
                    >
                      {!isDeletedForAll && onReply && (
                        <DropdownMenuItem onClick={() => onReply(message)}>
                          <Reply className="size-3.5" />
                          <span>Reply</span>
                        </DropdownMenuItem>
                      )}
                      {isOwn && !isDeletedForAll && Boolean(message.text) && onEdit && (
                        <DropdownMenuItem onClick={() => onEdit(message)}>
                          <Pencil className="size-3.5" />
                          <span>Edit</span>
                        </DropdownMenuItem>
                      )}
                      {onDelete && (
                        <>
                          {(!isDeletedForAll && (onReply || (isOwn && Boolean(message.text) && onEdit))) && (
                            <DropdownMenuSeparator />
                          )}
                          <DropdownMenuItem onClick={() => onDelete(message, "me")}>
                            <Trash2 className="size-3.5" />
                            <span>Delete for me</span>
                          </DropdownMenuItem>
                          {isOwn && !isDeletedForAll && (
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={() => onDelete(message, "everyone")}
                            >
                              <Trash2 className="size-3.5" />
                              <span>Delete for everyone</span>
                            </DropdownMenuItem>
                          )}
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            )}
          </div>

          {/* Reaction Chips */}
          {reactions.length > 0 && (
            <div
              className={cn(
                "flex flex-wrap items-center gap-1 mt-1",
                isOwn ? "justify-end" : "justify-start"
              )}
            >
              {reactions.map((reaction) => {
                const reactedByMe = currentUserId
                  ? reaction.userIds.includes(currentUserId)
                  : false;
                return (
                  <button
                    key={reaction.emoji}
                    type="button"
                    onClick={() => onReact?.(message, reaction.emoji)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors cursor-pointer select-none",
                      reactedByMe
                        ? "border-[#2563EB]/50 bg-[#2563EB]/15 text-foreground font-medium"
                        : "border-border bg-surface text-muted-foreground hover:bg-muted"
                    )}
                    aria-label={`${reaction.emoji} ${reaction.userIds.length}`}
                  >
                    <span>{reaction.emoji}</span>
                    <span className="tabular-nums text-[11px]">
                      {reaction.userIds.length}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Retry trigger on delivery failure */}
          {isOwn && isFailed && onRetry && (
            <button
              type="button"
              onClick={() => onRetry(message)}
              className="flex items-center gap-1 text-xs text-destructive hover:underline mt-1 px-1 cursor-pointer"
            >
              <AlertCircle className="size-3" />
              <span>Failed to send. Click to retry</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
});
