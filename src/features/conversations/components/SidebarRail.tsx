// src/features/conversations/components/SidebarRail.tsx
"use client";

import * as React from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { MessageSquare, Users } from "lucide-react";
import { useAppSelector } from "@/store/hooks";
import { selectSortedConversations } from "@/features/conversations/conversationsSlice";
import { ThemeToggle } from "@/components/ThemeToggle";
import { UserMenu } from "./UserMenu";
import { cn } from "@/lib/utils";

const NewChatDialog = dynamic(
  () => import("./NewChatDialog").then((mod) => mod.NewChatDialog),
  { ssr: false }
);

interface SidebarRailProps {
  sessionUser: {
    id: string;
    name: string;
    email: string;
    image?: string | null;
    username?: string | null;
  };
}

export function SidebarRail({ sessionUser }: SidebarRailProps) {
  const pathname = usePathname();
  const isChatActive = pathname.startsWith("/chat");

  const conversations = useAppSelector(selectSortedConversations);
  const totalUnread = React.useMemo(
    () => conversations.reduce((acc, c) => acc + (c.unreadCount || 0), 0),
    [conversations]
  );

  return (
    <nav
      className="hidden md:flex flex-col items-center justify-between w-16 h-full py-4 border-r border-border bg-surface shrink-0 select-none z-20 pb-24"
      aria-label="App Navigation Rail"
    >
      {/* Top section: Relay Logo */}
      <div className="flex flex-col items-center gap-6 w-full">
        <Link
          href="/chat"
          className="size-10 rounded-2xl bg-[#2563EB] text-white flex items-center justify-center shadow-md hover:bg-[#1D4ED8] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Relay Home"
          title="Relay"
        >
          <svg
            className="size-5.5 fill-current"
            viewBox="0 0 24 24"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path d="M12 3C6.477 3 2 6.94 2 11.8c0 2.76 1.453 5.226 3.738 6.786-.145 1.087-.638 2.508-1.572 3.633a.625.625 0 0 0 .618 1.011c2.257-.367 4.14-1.42 5.215-2.22.648.125 1.32.19 2.001.19 5.523 0 10-3.94 10-8.8S17.523 3 12 3z" />
          </svg>
        </Link>

        {/* Primary nav buttons */}
        <div className="flex flex-col items-center gap-2 w-full px-2">
          {/* Chats Tab */}
          <Link
            href="/chat"
            className={cn(
              "relative size-10 rounded-xl flex items-center justify-center transition-all group",
              isChatActive
                ? "bg-primary/10 text-primary font-semibold"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/70"
            )}
            title="Chats"
            aria-label="Chats"
          >
            <MessageSquare className="size-5 transition-transform group-hover:scale-105" />
            {isChatActive && (
              <span className="absolute -left-2 top-2.5 bottom-2.5 w-1 bg-[#2563EB] rounded-r-full" />
            )}
            {totalUnread > 0 && (
              <span className="absolute -top-1 -right-1 size-4 rounded-full bg-[#2563EB] text-white text-[9px] font-bold flex items-center justify-center shadow-xs">
                {totalUnread > 9 ? "9+" : totalUnread}
              </span>
            )}
          </Link>

          {/* Contacts / New Chat Action */}
          <NewChatDialog
            currentUserId={sessionUser.id}
            trigger={
              <button
                type="button"
                className="size-10 rounded-xl flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/70 transition-colors cursor-pointer group"
                title="Contacts & New Chat"
                aria-label="Contacts"
              >
                <Users className="size-5 transition-transform group-hover:scale-105" />
              </button>
            }
          />
        </div>
      </div>

      {/* Bottom section: Theme Toggle + User Avatar with Online status */}
      {/* Elevated with pb-6 to ensure Next.js dev tools (bottom-left) do not overlap icons */}
      <div className="flex flex-col items-center gap-3.5 w-full">
        <ThemeToggle />
        <div className="w-8 h-px bg-border/80" />
        <UserMenu user={sessionUser} compact={true} />
      </div>
    </nav>
  );
}
