"use client";

import * as React from "react";
import { useAppDispatch } from "@/store/hooks";
import { socketMarkRead } from "@/store/socketMiddleware";
import { resetUnread } from "@/features/conversations/conversationsSlice";

interface UseMarkReadOptions {
  conversationId: string;
  hasUnread?: boolean;
}

export function useMarkRead({
  conversationId,
  hasUnread = true,
}: UseMarkReadOptions) {
  const dispatch = useAppDispatch();

  React.useEffect(() => {
    const markAsRead = () => {
      if (document.visibilityState === "visible") {
        dispatch(socketMarkRead({ conversationId }));
        dispatch(resetUnread(conversationId));
      }
    };

    // Mark read on mount
    markAsRead();

    // Mark read on tab focus / visibility change
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        markAsRead();
      }
    };

    window.addEventListener("focus", markAsRead);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("focus", markAsRead);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [conversationId, hasUnread, dispatch]);
}
