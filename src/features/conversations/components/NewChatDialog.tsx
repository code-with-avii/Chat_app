// src/features/conversations/components/NewChatDialog.tsx
"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Search,
  SquarePen,
  Users,
  Loader2,
  Check,
  Mail,
  Copy,
  UserPlus,
  ArrowRight,
} from "lucide-react";
import { toast } from "sonner";
import { useAppDispatch } from "@/store/hooks";
import { createConversationThunk } from "@/features/conversations/conversationsSlice";
import { socketJoinConversation } from "@/store/socketMiddleware";
import {
  searchUsersApi,
  lookupUserApi,
  createInviteApi,
  type LookupResult,
} from "@/features/conversations/api";
import type { UserSummary } from "@/server/services/conversation.service";
import { classifyQuery } from "@/lib/classifyQuery";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

interface NewChatDialogProps {
  currentUserId: string;
  trigger: React.ReactElement;
}

export function NewChatDialog({ currentUserId, trigger }: NewChatDialogProps) {
  const [open, setOpen] = React.useState(false);
  const [isGroupMode, setIsGroupMode] = React.useState(false);
  const [groupName, setGroupName] = React.useState("");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [searchResults, setSearchResults] = React.useState<UserSummary[]>([]);
  const [lookupResult, setLookupResult] = React.useState<LookupResult | null>(null);
  const [selectedUserIds, setSelectedUserIds] = React.useState<string[]>([]);
  const [isSearching, setIsSearching] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const dispatch = useAppDispatch();
  const router = useRouter();

  // Reset all state when closing or after completion
  const handleOpenChange = (newOpen: boolean) => {
    setOpen(newOpen);
    if (!newOpen) {
      setSearchQuery("");
      setSearchResults([]);
      setLookupResult(null);
      setSelectedUserIds([]);
      setGroupName("");
      setIsGroupMode(false);
      setIsSearching(false);
      setIsSubmitting(false);
    }
  };

  // Debounced input processing (250 ms) with AbortController for canceling stale requests
  React.useEffect(() => {
    const trimmed = searchQuery.trim();

    if (!trimmed) {
      setSearchResults([]);
      setLookupResult(null);
      setIsSearching(false);
      return;
    }

    const controller = new AbortController();

    const timer = setTimeout(async () => {
      const classification = classifyQuery(trimmed);

      // In group mode: always query user directory by name / email query
      if (isGroupMode) {
        setIsSearching(true);
        try {
          const results = await searchUsersApi(trimmed);
          if (!controller.signal.aborted) {
            setSearchResults(results.filter((u) => u.id !== currentUserId));
          }
        } catch (err: unknown) {
          if (!controller.signal.aborted) {
            console.error("User search failed:", err);
          }
        } finally {
          if (!controller.signal.aborted) {
            setIsSearching(false);
          }
        }
        return;
      }

      // In direct chat mode: check format completeness first
      const hasAt = trimmed.includes("@");
      const digitCount = (trimmed.match(/\d/g) || []).length;
      const isLikelyPhone = /^[\d+()\s-]+$/.test(trimmed);

      // Incomplete email format: wait for full email, do not call server, avoid results flicker
      if (hasAt && classification.type !== "email") {
        setSearchResults([]);
        setLookupResult(null);
        setIsSearching(false);
        return;
      }

      // Incomplete phone number (< 10 digits): wait for full number, avoid flicker
      if (isLikelyPhone && digitCount < 10) {
        setSearchResults([]);
        setLookupResult(null);
        setIsSearching(false);
        return;
      }

      // Complete email or verified phone (>= 10 digits): call exact lookup API
      if (classification.type === "email" || classification.type === "phone") {
        setIsSearching(true);
        try {
          const result = await lookupUserApi(classification.value, controller.signal);
          if (!controller.signal.aborted) {
            setLookupResult(result);
            setSearchResults([]);
          }
        } catch (err: unknown) {
          if (!controller.signal.aborted) {
            console.error("Lookup failed:", err);
          }
        } finally {
          if (!controller.signal.aborted) {
            setIsSearching(false);
          }
        }
        return;
      }

      // Generic text query (name or username): fall back to searchUsersApi
      setIsSearching(true);
      try {
        const results = await searchUsersApi(trimmed);
        if (!controller.signal.aborted) {
          setSearchResults(results.filter((u) => u.id !== currentUserId));
          setLookupResult(null);
        }
      } catch (err: unknown) {
        if (!controller.signal.aborted) {
          console.error("User search failed:", err);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false);
        }
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, currentUserId, isGroupMode]);

  // Direct user conversation creation
  const handleSelectDirectUser = async (otherUserId: string) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const action = await dispatch(
        createConversationThunk({ otherUserId })
      );
      if (createConversationThunk.fulfilled.match(action)) {
        const conv = action.payload;
        dispatch(socketJoinConversation({ conversationId: conv._id }));
        handleOpenChange(false);
        router.push(`/chat/${conv._id}`);
      } else {
        toast.error(action.error.message || "Failed to start conversation");
      }
    } catch {
      toast.error("Failed to start conversation");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Group creation
  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!groupName.trim()) {
      toast.error("Please provide a group name");
      return;
    }
    if (selectedUserIds.length === 0) {
      toast.error("Please select at least one person to add to the group");
      return;
    }

    setIsSubmitting(true);
    try {
      const action = await dispatch(
        createConversationThunk({
          isGroup: true,
          name: groupName.trim(),
          memberIds: selectedUserIds,
        })
      );
      if (createConversationThunk.fulfilled.match(action)) {
        const conv = action.payload;
        dispatch(socketJoinConversation({ conversationId: conv._id }));
        handleOpenChange(false);
        router.push(`/chat/${conv._id}`);
      } else {
        toast.error(action.error.message || "Failed to create group");
      }
    } catch {
      toast.error("Failed to create group");
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleSelectGroupMember = (userId: string) => {
    setSelectedUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  // Send or copy invite
  const handleSendInvite = async (channel: "email" | "phone", value: string) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await createInviteApi(channel, value);
      if (channel === "email") {
        toast.success(`Invitation sent to ${value}`);
      } else {
        await navigator.clipboard.writeText(res.inviteLink);
        toast.success("Invite link copied to clipboard!");
      }
      handleOpenChange(false);
    } catch (err: unknown) {
      const msg = (err as { message?: string }).message || "Failed to send invitation";
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const isNativeButton = React.isValidElement(trigger)
    ? trigger.type === "button"
    : true;

  const currentClassification = classifyQuery(searchQuery);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger
        nativeButton={isNativeButton}
        render={trigger}
      />

      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between">
            <span>{isGroupMode ? "Create a Group" : "New Conversation"}</span>
            <Button
              variant="outline"
              size="xs"
              type="button"
              onClick={() => {
                setIsGroupMode(!isGroupMode);
                setSearchQuery("");
                setSearchResults([]);
                setLookupResult(null);
              }}
              className="text-xs"
            >
              {isGroupMode ? (
                <>
                  <SquarePen className="size-3 mr-1" />
                  Direct
                </>
              ) : (
                <>
                  <Users className="size-3 mr-1" />
                  New Group
                </>
              )}
            </Button>
          </DialogTitle>
        </DialogHeader>

        {isGroupMode ? (
          <form onSubmit={handleCreateGroup} className="space-y-4">
            <div className="space-y-2">
              <Input
                placeholder="Group Name (e.g. Project Team)"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                disabled={isSubmitting}
                autoFocus
              />
            </div>

            <div className="space-y-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <Input
                  placeholder="Search people to add..."
                  className="pl-9"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  disabled={isSubmitting}
                />
              </div>

              {selectedUserIds.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {selectedUserIds.length} member
                  {selectedUserIds.length === 1 ? "" : "s"} selected
                </p>
              )}
            </div>

            <ScrollArea className="h-48 border rounded-md p-2">
              {isSearching ? (
                <div className="flex items-center justify-center h-full py-8 text-muted-foreground">
                  <Loader2 className="size-5 animate-spin mr-2" />
                  Searching...
                </div>
              ) : searchResults.length === 0 ? (
                <p className="text-xs text-center text-muted-foreground py-8">
                  {searchQuery ? "No users found" : "Type to search for people"}
                </p>
              ) : (
                <div className="space-y-1">
                  {searchResults.map((user) => {
                    const isSelected = selectedUserIds.includes(user.id);
                    return (
                      <button
                        key={user.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => toggleSelectGroupMember(user.id)}
                        className={cn(
                          "w-full flex items-center justify-between p-2 rounded-lg cursor-pointer hover:bg-muted text-left transition select-none",
                          isSelected && "bg-muted/70"
                        )}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar className="size-8">
                            {user.image && (
                              <AvatarImage src={user.image} alt={user.name} />
                            )}
                            <AvatarFallback>
                              {user.name.slice(0, 2).toUpperCase()}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">
                              {user.name}
                            </p>
                            {user.username && (
                              <p className="text-xs text-muted-foreground truncate">
                                @{user.username}
                              </p>
                            )}
                          </div>
                        </div>
                        {isSelected && (
                          <div className="size-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
                            <Check className="size-3" />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </ScrollArea>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => handleOpenChange(false)}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting || !groupName.trim() || selectedUserIds.length === 0}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin mr-2" />
                    Creating...
                  </>
                ) : (
                  "Create Group"
                )}
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <Input
                placeholder="Search by name, email or phone number"
                className="pl-9"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                disabled={isSubmitting}
                autoFocus
              />
            </div>

            <ScrollArea className="h-64 border rounded-md p-2">
              {isSearching ? (
                <div className="flex items-center justify-center h-full py-12 text-muted-foreground">
                  <Loader2 className="size-5 animate-spin mr-2" />
                  Searching Relay...
                </div>
              ) : lookupResult?.found ? (
                <div className="space-y-2 p-1">
                  <p className="text-xs font-medium text-muted-foreground px-1">
                    Matched User
                  </p>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => handleSelectDirectUser(lookupResult.user.id)}
                    className="w-full flex items-center justify-between p-3 rounded-xl border border-border/70 hover:border-primary/50 hover:bg-muted/70 text-left transition cursor-pointer group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar className="size-10 border border-border/50">
                        {lookupResult.user.image && (
                          <AvatarImage
                            src={lookupResult.user.image}
                            alt={lookupResult.user.name}
                          />
                        )}
                        <AvatarFallback className="bg-primary/10 text-primary font-semibold">
                          {lookupResult.user.name.slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <span className="block text-sm font-semibold truncate group-hover:text-primary transition-colors">
                          {lookupResult.user.name}
                        </span>
                        {lookupResult.user.username && (
                          <span className="block text-xs text-muted-foreground truncate">
                            @{lookupResult.user.username}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="size-8 rounded-full bg-primary/10 group-hover:bg-primary text-primary group-hover:text-white flex items-center justify-center transition-colors shrink-0">
                      <ArrowRight className="size-4" />
                    </div>
                  </button>
                </div>
              ) : lookupResult && !lookupResult.found && lookupResult.inviteable ? (
                <div className="flex flex-col items-center justify-center py-8 px-4 text-center">
                  <div className="size-12 rounded-full bg-muted flex items-center justify-center mb-3 text-muted-foreground">
                    <UserPlus className="size-6" />
                  </div>
                  <h4 className="text-sm font-semibold text-foreground">
                    No user found on Relay
                  </h4>
                  <p className="text-xs text-muted-foreground mt-1 mb-4 max-w-xs">
                    {lookupResult.channel === "email"
                      ? "This email is not yet registered on Relay. Send them an invite to chat."
                      : "This phone number is not registered on Relay. Share an invitation link to start talking."}
                  </p>

                  {lookupResult.channel === "email" ? (
                    <Button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() =>
                        handleSendInvite("email", currentClassification.value)
                      }
                      className="gap-2"
                    >
                      <Mail className="size-4" />
                      {isSubmitting ? "Sending Invite..." : "Invite via Email"}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isSubmitting}
                      onClick={() =>
                        handleSendInvite("phone", currentClassification.value)
                      }
                      className="gap-2"
                    >
                      <Copy className="size-4" />
                      {isSubmitting ? "Creating link..." : "Copy invite link"}
                    </Button>
                  )}
                </div>
              ) : searchResults.length > 0 ? (
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground px-1 mb-1">
                    Matching Contacts
                  </p>
                  {searchResults.map((user) => (
                    <button
                      key={user.id}
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => handleSelectDirectUser(user.id)}
                      className="w-full flex items-center gap-3 p-2.5 rounded-xl cursor-pointer hover:bg-muted text-left transition select-none group"
                    >
                      <Avatar className="size-9 border border-border/40">
                        {user.image && (
                          <AvatarImage src={user.image} alt={user.name} />
                        )}
                        <AvatarFallback className="bg-primary/10 text-primary text-xs font-semibold">
                          {user.name.slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <span className="block text-sm font-medium truncate group-hover:text-primary transition-colors">
                          {user.name}
                        </span>
                        {user.username && (
                          <span className="block text-xs text-muted-foreground truncate">
                            @{user.username}
                          </span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center h-full py-10 text-muted-foreground">
                  <Search className="size-8 opacity-40 mb-2" />
                  <p className="text-xs text-center">
                    {searchQuery.trim()
                      ? "No user found"
                      : "Search by name, email or phone number"}
                  </p>
                </div>
              )}
            </ScrollArea>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
