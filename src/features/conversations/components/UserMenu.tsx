// src/features/conversations/components/UserMenu.tsx
"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { useAppDispatch } from "@/store/hooks";
import { socketDisconnect } from "@/store/socketMiddleware";
import { resetStore } from "@/store";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

interface UserMenuProps {
  user: {
    id: string;
    name: string;
    email: string;
    image?: string | null;
    username?: string | null;
  };
  compact?: boolean;
}

export function UserMenu({ user, compact = false }: UserMenuProps) {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const [isLoggingOut, setIsLoggingOut] = React.useState(false);

  const handleSignOut = async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    try {
      dispatch(socketDisconnect());
      dispatch(resetStore());
      await authClient.signOut();
    } catch (err) {
      console.error("Sign out error:", err);
    } finally {
      router.push("/login");
      router.refresh();
    }
  };

  const initials = user.name
    ? user.name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2)
    : "U";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="flex items-center gap-2.5 rounded-xl hover:bg-muted/80 p-1.5 transition text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring group"
        aria-label="User profile and settings"
      >
        <div className="relative shrink-0">
          <Avatar className="size-9 rounded-xl border border-border/60">
            {user.image && <AvatarImage src={user.image} alt={user.name} />}
            <AvatarFallback className="bg-primary/10 text-primary font-semibold text-xs rounded-xl">
              {initials}
            </AvatarFallback>
          </Avatar>
          <span
            className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full bg-[#1FB57A] ring-2 ring-card"
            title="Online"
          />
        </div>

        {!compact && (
          <div className="flex-1 min-w-0 pr-1">
            <span className="block text-sm font-medium text-foreground truncate leading-tight">
              {user.name}
            </span>
            <span className="block text-[11px] text-muted-foreground truncate">
              {user.email}
            </span>
          </div>
        )}
      </DropdownMenuTrigger>

      <DropdownMenuContent
        className="w-56 rounded-xl shadow-lg border-border"
        align={compact ? "start" : "start"}
        side={compact ? "right" : "top"}
        sideOffset={10}
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel className="font-normal p-2.5">
          <div className="flex flex-col space-y-1">
            <p className="text-sm font-semibold text-foreground truncate leading-tight">
              {user.name}
            </p>
            {user.username && (
              <p className="text-xs text-muted-foreground truncate">
                @{user.username}
              </p>
            )}
            <p className="text-xs text-muted-foreground truncate">
              {user.email}
            </p>
          </div>
        </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />

        <DropdownMenuItem
          disabled
          className="cursor-default text-xs text-muted-foreground"
        >
          <span className="size-2 rounded-full bg-[#1FB57A] mr-2" />
          Active now
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        <DropdownMenuItem
          onClick={handleSignOut}
          disabled={isLoggingOut}
          className="text-destructive focus:text-destructive cursor-pointer rounded-lg text-xs font-medium"
        >
          <LogOut className="mr-2 size-3.5" />
          <span>{isLoggingOut ? "Signing out..." : "Sign out"}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
