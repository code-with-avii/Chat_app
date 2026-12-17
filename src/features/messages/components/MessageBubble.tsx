// src/features/messages/components/MessageBubble.tsx
"use client";

import * as React from "react";
import Image from "next/image";
import { Check, CheckCheck, Clock, AlertCircle } from "lucide-react";
import type { UIMessage } from "@/features/messages/messagesSlice";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  getOptimizedImageUrl,
  getBlurPlaceholderUrl,
} from "@/lib/cloudinary-url";
import { formatTime } from "@/lib/format-time";
import { ImageLightbox } from "./ImageLightbox";
import { cn } from "@/lib/utils";

interface MessageBubbleProps {
  message: UIMessage;
  isOwn: boolean;
  showAvatar: boolean;
  isGrouped?: boolean;
  showDateSeparator?: boolean;
  dateLabel?: string;
  senderName?: string;
  senderImage?: string | null;
  onRetry?: (message: UIMessage) => void;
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
  onRetry,
}: MessageBubbleProps) {
  const [lightboxOpen, setLightboxOpen] = React.useState(false);

  const createdAtDate = new Date(message.createdAt);
  const timeString = isNaN(createdAtDate.getTime())
    ? ""
    : formatTime(createdAtDate);

  const isFailed = message.deliveryStatus === "failed";
  const isSending = message.deliveryStatus === "sending";

  // Optimized image thumbnail & blur placeholder
  const thumbnailUrl = message.imageUrl
    ? getOptimizedImageUrl(message.imageUrl, { width: 600, quality: "auto" })
    : undefined;

  const blurUrl = message.imageUrl
    ? getBlurPlaceholderUrl(message.imageUrl)
    : undefined;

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

          {/* Asymmetric Bubble: rounded-2xl rounded-br-xs (outgoing) | rounded-2xl rounded-bl-xs (incoming) */}
          <div
            className={cn(
              "px-4 py-2.5 text-sm leading-relaxed shadow-2xs transition-all relative break-words",
              isOwn
                ? "bg-[#2563EB] text-white rounded-2xl rounded-br-xs"
                : "bg-[var(--bubble-incoming)] text-foreground border border-border/60 rounded-2xl rounded-bl-xs",
              isFailed && "border border-destructive/60 bg-destructive/10 text-foreground"
            )}
          >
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
                {message.imageUrl && (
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
              <p className="whitespace-pre-wrap leading-relaxed">{message.text}</p>
            )}

            {/* Status & Bottom-Right Timestamp inside bubbles */}
            <div
              className={cn(
                "flex items-center justify-end gap-1.5 text-[10px] mt-1 select-none tabular-nums",
                isOwn ? "text-white/80" : "text-muted-foreground"
              )}
            >
              <span suppressHydrationWarning>{timeString}</span>

              {isOwn && (
                <span className="inline-flex items-center">
                  {isSending ? (
                    <span title="Sending">
                      <Clock className="size-3 animate-pulse opacity-70" />
                    </span>
                  ) : isFailed ? (
                    <span className="text-white bg-destructive/80 px-1 rounded text-[9px] font-bold">
                      Failed
                    </span>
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
