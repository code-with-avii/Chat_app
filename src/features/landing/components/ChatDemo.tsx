"use client";

import * as React from "react";
import { CheckCheck, Image as ImageIcon, Paperclip, Phone, Send, Video } from "lucide-react";

export function ChatDemo() {
  return (
    <div className="w-full max-w-md rounded-2xl border border-[#0E1626]/10 bg-white p-4 shadow-xl dark:border-white/10 dark:bg-[#0E1626] sm:p-5">
      {/* Chat Header */}
      <div className="flex items-center justify-between border-b border-[#0E1626]/10 pb-3 dark:border-white/10">
        <div className="flex items-center gap-3">
          <div className="relative">
            <div className="size-10 rounded-full bg-linear-to-tr from-[#2B44FF] to-[#6E85FF] flex items-center justify-center font-semibold text-white text-sm shadow-xs">
              ER
            </div>
            <span
              className="absolute bottom-0 right-0 size-2.5 rounded-full border-2 border-white bg-emerald-500 dark:border-[#0E1626]"
              title="Online"
            />
          </div>
          <div>
            <h3 className="text-sm font-semibold tracking-tight text-[#0E1626] dark:text-[#EEF1F8]">
              Elena Rostova
            </h3>
            <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
              Active now
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 text-[#0E1626]/40 dark:text-[#EEF1F8]/40">
          <button
            type="button"
            className="p-1.5 rounded-lg hover:bg-muted/50 hover:text-foreground transition-colors"
            aria-label="Call"
          >
            <Phone className="size-4" />
          </button>
          <button
            type="button"
            className="p-1.5 rounded-lg hover:bg-muted/50 hover:text-foreground transition-colors"
            aria-label="Video"
          >
            <Video className="size-4" />
          </button>
        </div>
      </div>

      {/* Message History */}
      <div className="my-4 space-y-3.5 text-xs sm:text-sm">
        {/* Incoming 1 */}
        <div className="flex gap-2 max-w-[85%]">
          <div className="rounded-2xl rounded-tl-sm bg-[#F4F6FA] dark:bg-white/5 px-3.5 py-2.5 text-[#0E1626] dark:text-[#EEF1F8]">
            <p>Hey! Did you check out the new real-time design system? ✨</p>
            <span className="mt-1 block text-[10px] text-[#0E1626]/50 dark:text-[#EEF1F8]/50">
              10:24 AM
            </span>
          </div>
        </div>

        {/* Outgoing 1 */}
        <div className="flex flex-col items-end ml-auto max-w-[85%]">
          <div className="rounded-2xl rounded-tr-sm bg-[#2B44FF] px-3.5 py-2.5 text-white shadow-xs">
            <p>Yes! Messages arrive the instant you send them. Zero delay.</p>
            <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-white/80">
              <span>10:25 AM</span>
              <CheckCheck className="size-3.5 text-white" aria-label="Read" />
            </div>
          </div>
        </div>

        {/* Outgoing 2 - Photo preview */}
        <div className="flex flex-col items-end ml-auto max-w-[85%]">
          <div className="rounded-2xl rounded-tr-sm bg-[#2B44FF] p-2 text-white shadow-xs">
            <div className="flex items-center gap-2 rounded-xl bg-white/10 px-2.5 py-2">
              <ImageIcon className="size-4 text-white" />
              <div className="text-left">
                <p className="text-xs font-medium leading-none">preview-v2.webp</p>
                <span className="text-[10px] text-white/70">Compressed & sent • 120 KB</span>
              </div>
            </div>
            <div className="mt-1 flex items-center justify-end gap-1 px-1 text-[10px] text-white/80">
              <span>10:25 AM</span>
              <CheckCheck className="size-3.5 text-white" />
            </div>
          </div>
        </div>

        {/* Incoming typing indicator */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-2xl rounded-tl-sm bg-[#F4F6FA] dark:bg-white/5 px-3.5 py-2.5">
            <span className="size-1.5 rounded-full bg-[#2B44FF] animate-bounce [animation-delay:-0.3s]" />
            <span className="size-1.5 rounded-full bg-[#2B44FF] animate-bounce [animation-delay:-0.15s]" />
            <span className="size-1.5 rounded-full bg-[#2B44FF] animate-bounce" />
            <span className="ml-1 text-[11px] font-medium text-[#0E1626]/60 dark:text-[#EEF1F8]/60">
              Elena is typing...
            </span>
          </div>
        </div>
      </div>

      {/* Mock Input Bar */}
      <div className="flex items-center gap-2 rounded-xl border border-[#0E1626]/10 bg-[#F4F6FA] dark:border-white/10 dark:bg-white/5 p-1.5">
        <button
          type="button"
          className="p-1.5 text-[#0E1626]/50 dark:text-[#EEF1F8]/50 hover:text-foreground transition-colors"
          aria-label="Attach photo"
        >
          <Paperclip className="size-4" />
        </button>
        <span className="flex-1 text-xs text-[#0E1626]/40 dark:text-[#EEF1F8]/40 select-none">
          Write a message...
        </span>
        <button
          type="button"
          className="flex size-7 items-center justify-center rounded-lg bg-[#2B44FF] text-white hover:bg-[#2339D6] transition-colors"
          aria-label="Send message"
        >
          <Send className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
