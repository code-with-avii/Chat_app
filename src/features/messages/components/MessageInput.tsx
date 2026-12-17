// src/features/messages/components/MessageInput.tsx
"use client";

import * as React from "react";
import { Check, Pencil, Plus, Reply, Send, Smile, UploadCloud, X } from "lucide-react";
import { toast } from "sonner";
import { useCloudinaryUpload } from "../hooks/useCloudinaryUpload";
import { ImagePreview } from "./ImagePreview";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

interface ReplyingToBanner {
  messageId: string;
  senderName: string;
  text?: string;
  imageUrl?: string;
}

interface EditingMessageBanner {
  messageId: string;
  text: string;
}

interface MessageInputProps {
  onSendMessage: (payload: { text?: string; imageUrl?: string }) => void;
  onTyping: () => void;
  onStopTyping: () => void;
  disabled?: boolean;
  replyingTo?: ReplyingToBanner | null;
  onCancelReply?: () => void;
  editingMessage?: EditingMessageBanner | null;
  onCancelEdit?: () => void;
  onSaveEdit?: (messageId: string, newText: string) => void;
}

const COMMON_EMOJIS = ["👍", "❤️", "🔥", "🎉", "😊", "😂", "🚀", "✨"];

export function MessageInput({
  onSendMessage,
  onTyping,
  onStopTyping,
  disabled = false,
  replyingTo = null,
  onCancelReply,
  editingMessage = null,
  onCancelEdit,
  onSaveEdit,
}: MessageInputProps) {
  const [text, setText] = React.useState(editingMessage?.text ?? "");
  const [stagedPreviewUrl, setStagedPreviewUrl] = React.useState<string | null>(null);
  const [uploadedImageUrl, setUploadedImageUrl] = React.useState<string | null>(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = React.useState(false);

  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const emojiPickerRef = React.useRef<HTMLDivElement>(null);

  const { upload, isUploading, progress, cancelUpload } = useCloudinaryUpload();

  // Auto-resize textarea up to 4 rows (~112px)
  const adjustHeight = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    const maxHeight = 112; // 4 rows max
    textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`;
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setText(e.target.value);
    adjustHeight();
    if (e.target.value.trim()) {
      onTyping();
    } else {
      onStopTyping();
    }
  };

  const handleProcessFile = async (file: File) => {
    const objectUrl = URL.createObjectURL(file);
    setStagedPreviewUrl(objectUrl);
    setUploadedImageUrl(null);

    const result = await upload(file);
    if (result?.url) {
      setUploadedImageUrl(result.url);
    } else {
      setStagedPreviewUrl(null);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleProcessFile(file);
    }
  };

  const handleRemoveImage = () => {
    cancelUpload();
    if (stagedPreviewUrl) {
      URL.revokeObjectURL(stagedPreviewUrl);
    }
    setStagedPreviewUrl(null);
    setUploadedImageUrl(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  // Paste-from-clipboard support
  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item && item.type.startsWith("image/")) {
        e.preventDefault();
        const file = item.getAsFile();
        if (file) {
          handleProcessFile(file);
        }
        break;
      }
    }
  };

  // Drag and drop handlers
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      const file = files[0];
      if (file && file.type.startsWith("image/")) {
        handleProcessFile(file);
      } else {
        toast.error("Please drop an image file");
      }
    }
  };

  const handleAddEmoji = (emoji: string) => {
    setText((prev) => prev + emoji);
    setShowEmojiPicker(false);
    setTimeout(() => {
      textareaRef.current?.focus();
      adjustHeight();
    }, 50);
  };

  // Click outside to close emoji picker
  React.useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        emojiPickerRef.current &&
        !emojiPickerRef.current.contains(e.target as Node)
      ) {
        setShowEmojiPicker(false);
      }
    };
    if (showEmojiPicker) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showEmojiPicker]);

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = text.trim();

    if (editingMessage) {
      if (!trimmed) {
        toast.info("Edited message cannot be empty");
        return;
      }
      onSaveEdit?.(editingMessage.messageId, trimmed);
      setText("");
      return;
    }

    if (isUploading) {
      toast.info("Image is still uploading, please wait a moment...");
      return;
    }

    if (!trimmed && !uploadedImageUrl) return;

    onSendMessage({
      text: trimmed || undefined,
      imageUrl: uploadedImageUrl || undefined,
    });

    // Reset input state
    setText("");
    setStagedPreviewUrl(null);
    setUploadedImageUrl(null);
    onStopTyping();

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      if (editingMessage) {
        onCancelEdit?.();
      } else if (replyingTo) {
        onCancelReply?.();
      }
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const isSendDisabled = editingMessage
    ? !text.trim() || disabled
    : (!text.trim() && !uploadedImageUrl) || isUploading || disabled;

  return (
    <footer
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="p-3 sm:p-4 shrink-0 bg-transparent relative z-10"
    >
      {/* Drag & Drop Overlay */}
      {isDragging && (
        <div className="absolute inset-x-4 bottom-4 top-0 bg-background/95 backdrop-blur-sm z-30 flex items-center justify-center rounded-3xl border-2 border-dashed border-primary">
          <div className="flex items-center gap-2 text-primary font-medium text-sm animate-pulse">
            <UploadCloud className="size-6 text-[#2563EB]" />
            <span>Drop image to attach</span>
          </div>
        </div>
      )}

      {/* Reply or Edit Context Banner */}
      {(editingMessage || replyingTo) && (
        <div className="max-w-3xl mx-auto mb-2 flex items-center justify-between gap-2 rounded-2xl border border-border/80 bg-surface/95 px-3.5 py-2 text-xs shadow-xs">
          <div className="flex items-center gap-2 min-w-0">
            {editingMessage ? (
              <Pencil className="size-3.5 text-[#2563EB] shrink-0" />
            ) : (
              <Reply className="size-3.5 text-[#2563EB] shrink-0" />
            )}
            <div className="min-w-0">
              <p className="font-semibold text-foreground truncate">
                {editingMessage
                  ? "Editing message"
                  : `Replying to ${replyingTo?.senderName}`}
              </p>
              <p className="text-muted-foreground truncate">
                {editingMessage
                  ? editingMessage.text
                  : replyingTo?.text || (replyingTo?.imageUrl ? "Photo" : "")}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6 rounded-full shrink-0 text-muted-foreground hover:text-foreground"
            onClick={editingMessage ? onCancelEdit : onCancelReply}
            aria-label={editingMessage ? "Cancel edit" : "Cancel reply"}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}

      {/* Image Preview & Upload Progress */}
      {stagedPreviewUrl && !editingMessage && (
        <div className="max-w-3xl mx-auto mb-2">
          <ImagePreview
            previewUrl={stagedPreviewUrl}
            isUploading={isUploading}
            progress={progress}
            onRemove={handleRemoveImage}
          />
        </div>
      )}

      {/* Floating Pill-Shaped Input Dock (rounded-3xl) */}
      <div className="max-w-3xl mx-auto relative">
        {/* Emoji Quick Picker Dropdown */}
        {showEmojiPicker && (
          <div
            ref={emojiPickerRef}
            className="absolute bottom-14 right-12 z-40 bg-surface border border-border shadow-xl rounded-2xl p-2 flex items-center gap-1.5 animate-in fade-in-0 zoom-in-95 duration-150"
          >
            {COMMON_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => handleAddEmoji(emoji)}
                className="size-8 rounded-lg hover:bg-muted flex items-center justify-center text-lg transition-transform hover:scale-120 cursor-pointer"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="flex items-end gap-2 bg-surface/95 backdrop-blur-md border border-border/80 shadow-lg rounded-3xl px-3 py-2 transition-all focus-within:ring-2 focus-within:ring-primary/40 focus-within:border-primary/50"
        >
          {/* Hidden file input */}
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileChange}
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="hidden"
            disabled={isUploading || disabled}
          />

          {/* Attachment + Button */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-9 rounded-full shrink-0 text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer transition-colors"
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading || disabled || Boolean(editingMessage)}
            aria-label="Add attachment"
            title="Add attachment"
          >
            <Plus className="size-5" />
          </Button>

          {/* Auto-resizing textarea */}
          <div className="flex-1 relative flex items-center min-w-0">
            <Textarea
              ref={textareaRef}
              rows={1}
              value={text}
              onChange={handleTextChange}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder="Type a message... (Press Enter to send, Shift+Enter for new line)"
              disabled={disabled}
              className="min-h-[36px] max-h-[112px] resize-none py-2 px-2 text-sm bg-transparent border-0 shadow-none focus-visible:ring-0 leading-relaxed text-foreground placeholder:text-muted-foreground/70"
              aria-label="Message text"
            />
          </div>

          {/* Emoji Trigger Button */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setShowEmojiPicker((prev) => !prev)}
            className="size-9 rounded-full shrink-0 text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer transition-colors"
            aria-label="Insert emoji"
            title="Insert emoji"
          >
            <Smile className="size-5" />
          </Button>

          {/* Circular #2563EB Send / Save Edit Button */}
          <Button
            type="submit"
            size="icon"
            disabled={isSendDisabled}
            className={cn(
              "size-9 rounded-full shrink-0 transition-all shadow-md cursor-pointer",
              isSendDisabled
                ? "bg-muted text-muted-foreground opacity-50 cursor-not-allowed"
                : "bg-[#2563EB] hover:bg-[#1D4ED8] text-white active:scale-95"
            )}
            aria-label={editingMessage ? "Save edit" : "Send message"}
          >
            {editingMessage ? (
              <Check className="size-4" />
            ) : (
              <Send className="size-4" />
            )}
          </Button>
        </form>
      </div>
    </footer>
  );
}
