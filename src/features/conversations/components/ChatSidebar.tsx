// src/features/conversations/components/ChatSidebar.tsx
"use client";

import * as React from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { MessageSquare, Users } from "lucide-react";
import { SidebarRail } from "./SidebarRail";
import { ConversationList } from "./ConversationList";
import { UserMenu } from "./UserMenu";

const NewChatDialog = dynamic(
  () => import("./NewChatDialog").then((mod) => mod.NewChatDialog),
  { ssr: false }
);
import { ThemeToggle } from "@/components/ThemeToggle";
import { cn } from "@/lib/utils";

interface ChatSidebarProps {
  sessionUser: {
    id: string;
    name: string;
    email: string;
    image?: string | null;
    username?: string | null;
  };
}

export function ChatSidebar({ sessionUser }: ChatSidebarProps) {
  const pathname = usePathname();

  // On mobile: collapse sidebar when viewing a specific active chat (e.g. /chat/conv_123)
  const isConversationOpen = pathname.startsWith("/chat/") && pathname !== "/chat";

  return (
    <div
      className={cn(
        "flex h-full shrink-0 transition-all z-10",
        isConversationOpen ? "hidden md:flex" : "flex w-full md:w-auto"
      )}
    >
      {/* 1. Left Navigation Rail (64px) - Desktop only */}
      <SidebarRail sessionUser={sessionUser} />

      {/* 2. Conversation Sidebar (w-full on mobile, w-80 lg:w-96 on desktop) */}
      <aside
        className="flex flex-col h-full bg-surface w-full md:w-80 lg:w-96 shrink-0"
        aria-label="Messages list"
      >
        <div className="flex-1 min-h-0 overflow-hidden">
          <ConversationList currentUserId={sessionUser.id} />
        </div>

        {/* Mobile-only Bottom Navigation Bar */}
        <div className="md:hidden border-t border-border bg-surface/95 backdrop-blur-md px-6 py-2 flex items-center justify-around shrink-0 pb-6">
          <Link
            href="/chat"
            className="flex flex-col items-center gap-1 text-[#2563EB] font-medium text-xs py-1"
          >
            <MessageSquare className="size-5" />
            <span>Chats</span>
          </Link>

          <NewChatDialog
            currentUserId={sessionUser.id}
            trigger={
              <button
                type="button"
                className="flex flex-col items-center gap-1 text-muted-foreground hover:text-foreground text-xs py-1 cursor-pointer"
              >
                <Users className="size-5" />
                <span>Contacts</span>
              </button>
            }
          />

          <div className="flex flex-col items-center gap-1 text-muted-foreground text-xs py-1">
            <ThemeToggle />
          </div>

          <div className="flex items-center">
            <UserMenu user={sessionUser} compact={true} />
          </div>
        </div>
      </aside>
    </div>
  );
}
