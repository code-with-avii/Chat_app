// src/features/conversations/components/ConversationList.tsx
"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { useParams, useRouter } from "next/navigation";
import { MessageSquare, Search, SquarePen, X } from "lucide-react";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import {
  fetchConversationsThunk,
  selectSortedConversations,
  selectConversationsStatus,
  setActiveConversation,
} from "@/features/conversations/conversationsSlice";
import { selectOnlineUserIds } from "@/features/presence/presenceSlice";
import { ConversationItem } from "./ConversationItem";
import { OnlineDot } from "@/features/presence/components/OnlineDot";

const NewChatDialog = dynamic(
  () => import("./NewChatDialog").then((mod) => mod.NewChatDialog),
  { ssr: false }
);
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type FilterTab = "all" | "unread" | "groups";

interface ConversationListProps {
  currentUserId: string;
}

export function ConversationList({ currentUserId }: ConversationListProps) {
  const dispatch = useAppDispatch();
  const router = useRouter();
  const params = useParams();
  const searchInputRef = React.useRef<HTMLInputElement>(null);

  const activeConversationId =
    typeof params?.conversationId === "string" ? params.conversationId : null;

  const allConversations = useAppSelector(selectSortedConversations);
  const status = useAppSelector(selectConversationsStatus);
  const onlineUserIds = useAppSelector(selectOnlineUserIds);

  const [activeTab, setActiveTab] = React.useState<FilterTab>("all");
  const [searchQuery, setSearchQuery] = React.useState("");

  React.useEffect(() => {
    if (status === "idle") {
      dispatch(fetchConversationsThunk());
    }
  }, [status, dispatch]);

  // Synchronize active conversation with Redux
  React.useEffect(() => {
    dispatch(setActiveConversation(activeConversationId));
  }, [activeConversationId, dispatch]);

  // Ctrl + K shortcut to focus search bar
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Compute Active Now Contacts (Online contacts from conversations)
  const activeNowContacts = React.useMemo(() => {
    const contactsMap = new Map<
      string,
      { id: string; name: string; image?: string | null; conversationId: string }
    >();

    for (const conv of allConversations) {
      if (!conv.isGroup) {
        const other = conv.memberUsers?.find((m) => m.id !== currentUserId);
        if (other && (onlineUserIds.includes(other.id) || onlineUserIds.length > 0)) {
          if (!contactsMap.has(other.id)) {
            contactsMap.set(other.id, {
              id: other.id,
              name: other.name,
              image: other.image,
              conversationId: conv._id,
            });
          }
        }
      }
    }
    return Array.from(contactsMap.values());
  }, [allConversations, currentUserId, onlineUserIds]);

  // Tab counts
  const unreadCount = React.useMemo(
    () => allConversations.filter((c) => (c.unreadCount || 0) > 0).length,
    [allConversations]
  );
  const groupsCount = React.useMemo(
    () => allConversations.filter((c) => c.isGroup).length,
    [allConversations]
  );

  // Filter conversations by active tab and search query
  const filteredConversations = React.useMemo(() => {
    let list = allConversations;

    // Apply active tab filter
    if (activeTab === "unread") {
      list = list.filter((conv) => (conv.unreadCount || 0) > 0);
    } else if (activeTab === "groups") {
      list = list.filter((conv) => conv.isGroup);
    }

    // Apply search filter
    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase().trim();

    return list.filter((conv) => {
      if (conv.isGroup && conv.name?.toLowerCase().includes(q)) return true;
      const other = conv.memberUsers?.find((m) => m.id !== currentUserId);
      if (other?.name?.toLowerCase().includes(q)) return true;
      if (other?.email?.toLowerCase().includes(q)) return true;
      if (conv.lastMessage?.text?.toLowerCase().includes(q)) return true;
      return false;
    });
  }, [allConversations, activeTab, searchQuery, currentUserId]);

  return (
    <div className="flex flex-col h-full w-full bg-surface border-r border-border overflow-hidden select-none">
      {/* 1. Messages Header with New Message button */}
      <header className="h-16 px-4 border-b border-border flex items-center justify-between shrink-0 bg-surface">
        <h1 className="text-xl font-bold tracking-tight text-foreground">
          Messages
        </h1>

        <NewChatDialog
          currentUserId={currentUserId}
          trigger={
            <button
              type="button"
              className="size-9 rounded-xl hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="New message"
              title="New message"
            >
              <SquarePen className="size-4.5" />
            </button>
          }
        />
      </header>

      {/* 2. Rounded Search Bar with Ctrl + K badge */}
      <div className="px-3.5 pt-3 pb-2 shrink-0">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
          <Input
            ref={searchInputRef}
            placeholder="Search conversations..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 pr-14 h-9.5 text-xs sm:text-sm bg-muted/50 border-border/70 rounded-2xl focus-visible:ring-1 focus-visible:ring-primary transition-all"
            aria-label="Search conversations"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground size-5 flex items-center justify-center cursor-pointer transition-colors"
              aria-label="Clear search"
            >
              <X className="size-3.5" />
            </button>
          ) : (
            <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none hidden sm:inline-flex items-center gap-0.5 rounded border border-border/80 bg-background px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground shadow-2xs">
              <span className="text-[9px]">Ctrl</span> K
            </kbd>
          )}
        </div>
      </div>

      {/* 3. Horizontal Row of "Active Now" Contact Avatars */}
      {activeNowContacts.length > 0 && !searchQuery && (
        <div className="px-3 pt-2 pb-3 shrink-0 border-b border-border/50">
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Active Now
            </span>
            <span className="text-[10px] text-muted-foreground font-medium">
              {activeNowContacts.length} online
            </span>
          </div>

          <div className="flex items-center gap-3 overflow-x-auto no-scrollbar py-0.5 px-1">
            {activeNowContacts.map((contact) => (
              <button
                key={contact.id}
                type="button"
                onClick={() => router.push(`/chat/${contact.conversationId}`)}
                className="flex flex-col items-center gap-1 shrink-0 group focus:outline-none cursor-pointer"
                title={contact.name}
              >
                <div className="relative">
                  <Avatar className="size-11 rounded-full ring-2 ring-transparent group-hover:ring-primary/40 transition-all">
                    {contact.image && (
                      <AvatarImage src={contact.image} alt={contact.name} />
                    )}
                    <AvatarFallback className="bg-primary/10 text-primary font-semibold text-xs">
                      {contact.name[0]?.toUpperCase() || "U"}
                    </AvatarFallback>
                  </Avatar>
                  <OnlineDot
                    userId={contact.id}
                    className="absolute bottom-0 right-0 size-3 ring-2 ring-surface"
                  />
                </div>
                <span className="text-[11px] text-muted-foreground group-hover:text-foreground font-medium truncate max-w-[52px]">
                  {contact.name.split(" ")[0]}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 4. Segmented Filter Tabs: All, Unread, Groups */}
      <div className="px-3 py-2 shrink-0">
        <div className="flex items-center gap-1 p-1 bg-muted/60 rounded-xl text-xs font-medium text-muted-foreground">
          <button
            type="button"
            onClick={() => setActiveTab("all")}
            className={cn(
              "flex-1 py-1.5 px-2 rounded-lg text-center transition-all cursor-pointer flex items-center justify-center gap-1.5",
              activeTab === "all"
                ? "bg-card text-foreground font-semibold shadow-2xs"
                : "hover:text-foreground"
            )}
          >
            <span>All</span>
            <span className="text-[10px] opacity-70">
              ({allConversations.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("unread")}
            className={cn(
              "flex-1 py-1.5 px-2 rounded-lg text-center transition-all cursor-pointer flex items-center justify-center gap-1.5",
              activeTab === "unread"
                ? "bg-card text-foreground font-semibold shadow-2xs"
                : "hover:text-foreground"
            )}
          >
            <span>Unread</span>
            {unreadCount > 0 && (
              <span className="h-4 min-w-4 px-1 rounded-full bg-[#2563EB] text-white text-[10px] font-bold flex items-center justify-center shadow-xs">
                {unreadCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("groups")}
            className={cn(
              "flex-1 py-1.5 px-2 rounded-lg text-center transition-all cursor-pointer flex items-center justify-center gap-1.5",
              activeTab === "groups"
                ? "bg-card text-foreground font-semibold shadow-2xs"
                : "hover:text-foreground"
            )}
          >
            <span>Groups</span>
            {groupsCount > 0 && (
              <span className="text-[10px] opacity-70">
                ({groupsCount})
              </span>
            )}
          </button>
        </div>
      </div>

      {/* 5. Scrollable Conversation List */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {status === "loading" && allConversations.length === 0 ? (
          <div className="p-3 space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 p-2">
                <Skeleton className="size-11 rounded-full shrink-0" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-3/4 rounded" />
                  <Skeleton className="h-3 w-1/2 rounded" />
                </div>
              </div>
            ))}
          </div>
        ) : allConversations.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-6 text-center h-64 text-muted-foreground">
            <div className="size-12 rounded-2xl bg-muted/60 flex items-center justify-center mb-3">
              <MessageSquare className="size-6 opacity-40 text-muted-foreground" />
            </div>
            <p className="text-sm font-semibold text-foreground">No conversations yet</p>
            <p className="text-xs text-muted-foreground mt-1 max-w-[200px]">
              Tap the new message icon above to start chatting with anyone.
            </p>
          </div>
        ) : filteredConversations.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-6 text-center h-48 text-muted-foreground">
            <p className="text-sm font-semibold text-foreground">No matches found</p>
            <p className="text-xs text-muted-foreground mt-1">
              {searchQuery
                ? `No conversations match "${searchQuery}"`
                : activeTab === "unread"
                ? "You're all caught up! No unread messages."
                : "No group conversations yet."}
            </p>
          </div>
        ) : (
          <ScrollArea className="flex-1 px-2.5 py-1 h-full">
            <div className="space-y-1 pb-4">
              {filteredConversations.map((conv) => (
                <ConversationItem
                  key={conv._id}
                  conversationId={conv._id}
                  currentUserId={currentUserId}
                  isActive={activeConversationId === conv._id}
                />
              ))}
            </div>
          </ScrollArea>
        )}
      </div>
    </div>
  );
}
