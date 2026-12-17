"use client";

import * as React from "react";
import type { UIMessage } from "@/features/messages/messagesSlice";

interface UseAutoScrollOptions {
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  messages: UIMessage[];
  currentUserId: string;
}

export function useAutoScroll({
  scrollContainerRef,
  messages,
  currentUserId,
}: UseAutoScrollOptions) {
  const [showScrollBottomButton, setShowScrollBottomButton] =
    React.useState(false);
  const isNearBottomRef = React.useRef(true);
  const prevMessagesLengthRef = React.useRef(messages.length);

  const checkIfNearBottom = React.useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const threshold = 150; // px from bottom
    const distanceToBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;

    const nearBottom = distanceToBottom <= threshold;
    isNearBottomRef.current = nearBottom;
    setShowScrollBottomButton(!nearBottom);
  }, [scrollContainerRef]);

  const scrollToBottom = React.useCallback(
    (smooth = true) => {
      const container = scrollContainerRef.current;
      if (!container) return;

      container.scrollTo({
        top: container.scrollHeight,
        behavior: smooth ? "smooth" : "auto",
      });
      setShowScrollBottomButton(false);
      isNearBottomRef.current = true;
    },
    [scrollContainerRef]
  );

  // Monitor scroll events on the container
  React.useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleScroll = () => {
      checkIfNearBottom();
    };

    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      container.removeEventListener("scroll", handleScroll);
    };
  }, [scrollContainerRef, checkIfNearBottom]);

  // When new messages arrive
  React.useEffect(() => {
    const prevCount = prevMessagesLengthRef.current;
    prevMessagesLengthRef.current = messages.length;

    if (messages.length === 0) return;

    const lastMessage = messages[messages.length - 1];
    const isMyMessage = lastMessage?.sender === currentUserId;

    // Scroll to bottom immediately on initial mount or when user sends a message
    if (prevCount === 0 || isMyMessage) {
      scrollToBottom(false);
      return;
    }

    // On incoming message from others: scroll if already near bottom, else show indicator
    if (isNearBottomRef.current) {
      scrollToBottom(true);
    } else {
      setShowScrollBottomButton(true);
    }
  }, [messages, currentUserId, scrollToBottom]);

  return {
    showScrollBottomButton,
    scrollToBottom,
  };
}
