"use client";

import * as React from "react";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import {
  fetchMessagesThunk,
  selectConversationPaginationMeta,
} from "@/features/messages/messagesSlice";

interface UseInfiniteMessagesOptions {
  conversationId: string;
  topSentinelRef?: React.RefObject<HTMLDivElement | null>;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
}

export function useInfiniteMessages({
  conversationId,
  topSentinelRef,
  scrollContainerRef,
}: UseInfiniteMessagesOptions) {
  const dispatch = useAppDispatch();
  const meta = useAppSelector((state) =>
    selectConversationPaginationMeta(state, conversationId)
  );

  const prevScrollHeightRef = React.useRef<number>(0);
  const prevScrollTopRef = React.useRef<number>(0);
  const isFetchingOlderRef = React.useRef<boolean>(false);

  // Initial fetch for the conversation
  React.useEffect(() => {
    if (conversationId && meta.status === "idle") {
      dispatch(fetchMessagesThunk({ conversationId }));
    }
  }, [conversationId, meta.status, dispatch]);

  const loadMore = React.useCallback(async () => {
    if (
      !conversationId ||
      !meta.hasMore ||
      !meta.nextCursor ||
      meta.status === "loading" ||
      isFetchingOlderRef.current
    ) {
      return;
    }

    isFetchingOlderRef.current = true;
    try {
      await dispatch(
        fetchMessagesThunk({
          conversationId,
          cursor: meta.nextCursor,
        })
      );
    } finally {
      isFetchingOlderRef.current = false;
    }
  }, [conversationId, meta.hasMore, meta.nextCursor, meta.status, dispatch]);

  // Optional legacy top sentinel intersection observer when not using Virtuoso startReached
  React.useEffect(() => {
    const sentinel = topSentinelRef?.current;
    const container = scrollContainerRef?.current;
    if (!sentinel || !container) return;

    const observer = new IntersectionObserver(
      async (entries) => {
        const first = entries[0];
        if (
          first &&
          first.isIntersecting &&
          meta.hasMore &&
          meta.status !== "loading" &&
          !isFetchingOlderRef.current
        ) {
          isFetchingOlderRef.current = true;
          prevScrollHeightRef.current = container.scrollHeight;
          prevScrollTopRef.current = container.scrollTop;

          await dispatch(
            fetchMessagesThunk({
              conversationId,
              cursor: meta.nextCursor,
            })
          );

          requestAnimationFrame(() => {
            if (scrollContainerRef.current) {
              const newScrollHeight = scrollContainerRef.current.scrollHeight;
              const heightDiff =
                newScrollHeight - prevScrollHeightRef.current;
              scrollContainerRef.current.scrollTop =
                prevScrollTopRef.current + heightDiff;
            }
            isFetchingOlderRef.current = false;
          });
        }
      },
      {
        root: container,
        rootMargin: "100px 0px 0px 0px",
        threshold: 0.1,
      }
    );

    observer.observe(sentinel);

    return () => {
      observer.disconnect();
    };
  }, [conversationId, meta.hasMore, meta.nextCursor, meta.status, dispatch, topSentinelRef, scrollContainerRef]);

  return {
    isLoadingMore: meta.status === "loading" && !!meta.nextCursor,
    isInitialLoading: meta.status === "loading" && !meta.nextCursor,
    hasMore: meta.hasMore,
    prependedCount: meta.prependedCount ?? 0,
    loadMore,
  };
}
