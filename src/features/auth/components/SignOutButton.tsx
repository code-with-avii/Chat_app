"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LogOut, Loader2 } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";

interface SignOutButtonProps {
  className?: string;
  variant?: "default" | "destructive" | "outline" | "secondary" | "ghost" | "link";
  showIcon?: boolean;
  label?: string;
}

export function SignOutButton({
  className,
  variant = "ghost",
  showIcon = true,
  label = "Sign Out",
}: SignOutButtonProps) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();

  const handleSignOut = () => {
    startTransition(async () => {
      try {
        await authClient.signOut();
        toast.success("Signed out successfully");
        router.push("/login");
        router.refresh();
      } catch (err: unknown) {
        const error = err as { message?: string };
        toast.error(error.message || "Failed to sign out");
      }
    });
  };

  return (
    <Button
      variant={variant}
      onClick={handleSignOut}
      disabled={isPending}
      className={className}
      aria-label="Sign out of account"
    >
      {isPending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      ) : showIcon ? (
        <LogOut className="size-4" aria-hidden="true" />
      ) : null}
      {label && <span className={showIcon ? "ml-2" : ""}>{label}</span>}
    </Button>
  );
}
