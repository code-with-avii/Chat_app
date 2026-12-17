"use client";

import { cn } from "cn";

interface TypingIndicatorProps {
  usernames?: string[];
  className?: string;
  showText?: boolean;
}

export function TypingIndicator({
  usernames = [],
  className,
  showText = true,
}: TypingIndicatorProps) {
  const label =
    usernames.length === 1
      ? `${usernames[0]} is typing...`
      : usernames.length === 2
      ? `${usernames[0]} and ${usernames[1]} are typing...`
      : usernames.length > 2
      ? "Several people are typing..."
      : "Typing...";

  return (
    <div
      className={cn(
        "inline-flex items-center gap-1.5 text-xs text-muted-foreground",
        className
      )}
      aria-live="polite"
      role="status"
    >
      <div className="flex items-center gap-0.5">
        <span className="size-1.5 rounded-full bg-primary/70 animate-bounce [animation-delay:-0.3s]" />
        <span className="size-1.5 rounded-full bg-primary/70 animate-bounce [animation-delay:-0.15s]" />
        <span className="size-1.5 rounded-full bg-primary/70 animate-bounce" />
      </div>
      {showText && <span className="italic">{label}</span>}
    </div>
  );
}
