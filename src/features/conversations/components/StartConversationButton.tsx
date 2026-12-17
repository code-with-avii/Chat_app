// src/features/conversations/components/StartConversationButton.tsx
"use client";

import dynamic from "next/dynamic";
import { MessageSquarePlus } from "lucide-react";

const NewChatDialog = dynamic(
  () => import("./NewChatDialog").then((mod) => mod.NewChatDialog),
  { ssr: false }
);

interface StartConversationButtonProps {
  currentUserId: string;
}

export function StartConversationButton({
  currentUserId,
}: StartConversationButtonProps) {
  return (
    <NewChatDialog
      currentUserId={currentUserId}
      trigger={
        <button
          type="button"
          className="gap-2 bg-[#2B44FF] text-white hover:bg-[#2339D6] cursor-pointer inline-flex items-center justify-center px-4.5 py-2.5 rounded-xl font-medium text-sm transition shadow-sm"
        >
          <MessageSquarePlus className="size-4" />
          Start a conversation
        </button>
      }
    />
  );
}
