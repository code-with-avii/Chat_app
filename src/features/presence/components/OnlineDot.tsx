"use client";

import { useAppSelector } from "@/store/hooks";
import { selectIsOnline } from "@/features/presence/presenceSlice";
import { cn } from "@/lib/utils";

interface OnlineDotProps {
  userId?: string;
  isOnline?: boolean;
  className?: string;
}

export function OnlineDot({ userId, isOnline: explicitOnline, className }: OnlineDotProps) {
  const isUserOnline = useAppSelector((state) =>
    userId ? selectIsOnline(state, userId) : false
  );

  const active = explicitOnline !== undefined ? explicitOnline : isUserOnline;

  if (!active) return null;

  return (
    <span
      className={cn(
        "size-2.5 rounded-full bg-[var(--online)] ring-2 ring-card shrink-0",
        className
      )}
      aria-label="Online"
      role="status"
    />
  );
}
