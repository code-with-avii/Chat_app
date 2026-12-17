"use client";

import * as React from "react";
import { useAppDispatch } from "@/store/hooks";
import { socketMarkRead } from "@/store/socketMiddleware";
import { resetUnread } from "@/features/conversations/conversationsSlice";

interface UseMarkReadOptions {
  conversationId: string;
  hasUnread?: boolean;
  lastMessageId?: string;
}

export function useMarkRead({
  conversationId,
  hasUnread = true,
  lastMessageId,
}: UseMarkReadOptions) {
  const dispatch = useAppDispatch();
  const lastMarkedKeyRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!conversationId) return;

    const markAsRead = (force = false) => {
      if (document.visibilityState !== "visible") return;
      const key = `${conversationId}:${lastMessageId ?? "all"}`;
      if (!force && lastMarkedKeyRef.current === key && !hasUnread) {
        return;
      }
      lastMarkedKeyRef.current = key;
      dispatch(
        socketMarkRead({
          conversationId,
          ...(lastMessageId ? { lastReadMessageId: lastMessageId } : {}),
        })
      );
      dispatch(resetUnread(conversationId));
    };

    // Mark read on mount or when latest message changes
    markAsRead();

    // Mark read on tab focus / visibility change
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        markAsRead(true);
      }
    };
    const handleFocus = () => markAsRead(true);

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [conversationId, hasUnread, lastMessageId, dispatch]);
}
