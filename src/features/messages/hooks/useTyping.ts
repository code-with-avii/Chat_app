"use client";

import * as React from "react";
import { useAppDispatch } from "@/store/hooks";
import {
  socketTypingStart,
  socketTypingStop,
} from "@/store/socketMiddleware";

interface UseTypingOptions {
  conversationId: string;
}

export function useTyping({ conversationId }: UseTypingOptions) {
  const dispatch = useAppDispatch();
  const isTypingRef = React.useRef(false);
  const timeoutRef = React.useRef<NodeJS.Timeout | null>(null);

  const handleTyping = React.useCallback(() => {
    // Emit typing:start once when typing begins
    if (!isTypingRef.current) {
      isTypingRef.current = true;
      dispatch(socketTypingStart({ conversationId }));
    }

    // Reset 2-second idle timeout
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    timeoutRef.current = setTimeout(() => {
      if (isTypingRef.current) {
        isTypingRef.current = false;
        dispatch(socketTypingStop({ conversationId }));
      }
    }, 2000);
  }, [conversationId, dispatch]);

  const stopTyping = React.useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }

    if (isTypingRef.current) {
      isTypingRef.current = false;
      dispatch(socketTypingStop({ conversationId }));
    }
  }, [conversationId, dispatch]);

  React.useEffect(() => {
    return () => {
      // Clean up typing state on unmount or conversation change
      stopTyping();
    };
  }, [stopTyping]);

  return {
    handleTyping,
    stopTyping,
  };
}
