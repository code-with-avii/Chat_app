// src/features/conversations/components/UserMenu.tsx
"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LogOut, Phone, Loader2, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { useAppDispatch } from "@/store/hooks";
import { socketDisconnect } from "@/store/socketMiddleware";
import { fetchConversationsThunk } from "@/features/conversations/conversationsSlice";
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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  const [phoneDialogOpen, setPhoneDialogOpen] = React.useState(false);
  const [phoneInput, setPhoneInput] = React.useState("");
  const [phoneCode, setPhoneCode] = React.useState("");
  const [codeSent, setCodeSent] = React.useState(false);
  const [verifiedPhone, setVerifiedPhone] = React.useState<string | null>(null);
  const [isPhoneBusy, setIsPhoneBusy] = React.useState(false);

  const handleRequestPhoneOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneInput.trim() || isPhoneBusy) return;
    setIsPhoneBusy(true);
    try {
      const res = await fetch("/api/user/phone/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phoneInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to send verification code");
      }
      setPhoneInput(data.phone);
      setCodeSent(true);
      toast.success("Verification code sent to your email!");
    } catch (err: unknown) {
      toast.error((err as Error).message || "Failed to send code");
    } finally {
      setIsPhoneBusy(false);
    }
  };

  const handleConfirmPhoneOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneInput.trim() || phoneCode.trim().length !== 6 || isPhoneBusy) return;
    setIsPhoneBusy(true);
    try {
      const res = await fetch("/api/user/phone/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: phoneInput.trim(),
          code: phoneCode.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Invalid verification code");
      }
      setVerifiedPhone(data.phone);
      setCodeSent(false);
      setPhoneCode("");
      if (data.acceptedInvitesCount > 0) {
        dispatch(fetchConversationsThunk());
      }
      toast.success("Mobile number verified!");
    } catch (err: unknown) {
      toast.error((err as Error).message || "Verification failed");
    } finally {
      setIsPhoneBusy(false);
    }
  };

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
          onClick={() => setPhoneDialogOpen(true)}
          className="cursor-pointer rounded-lg text-xs font-medium"
        >
          <Phone className="mr-2 size-3.5" />
          <span>Verify mobile number</span>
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

      <Dialog open={phoneDialogOpen} onOpenChange={setPhoneDialogOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Mobile Number Verification</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Verify your mobile number so friends with your number can find you on Relay and pending phone invites connect automatically.
            </p>

            {verifiedPhone && (
              <div className="flex items-center gap-2 rounded-lg bg-[#1FB57A]/10 px-3 py-2 text-xs text-[#1FB57A] font-medium">
                <CheckCircle2 className="size-4 shrink-0" />
                <span>Verified: {verifiedPhone}</span>
              </div>
            )}

            <form onSubmit={handleRequestPhoneOtp} className="space-y-2">
              <Label htmlFor="settings-phone" className="text-xs">
                Mobile number
              </Label>
              <div className="flex gap-2">
                <Input
                  id="settings-phone"
                  type="tel"
                  placeholder="+1 415 555 2671"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  disabled={isPhoneBusy}
                />
                <Button
                  type="submit"
                  variant="outline"
                  disabled={isPhoneBusy || !phoneInput.trim()}
                >
                  {isPhoneBusy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : codeSent ? (
                    "Resend"
                  ) : (
                    "Send code"
                  )}
                </Button>
              </div>
            </form>

            {codeSent && (
              <form onSubmit={handleConfirmPhoneOtp} className="space-y-2">
                <Label htmlFor="settings-phone-otp" className="text-xs">
                  6-digit verification code
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="settings-phone-otp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="123456"
                    value={phoneCode}
                    onChange={(e) => setPhoneCode(e.target.value)}
                    disabled={isPhoneBusy}
                  />
                  <Button
                    type="submit"
                    disabled={isPhoneBusy || phoneCode.trim().length !== 6}
                  >
                    Verify
                  </Button>
                </div>
              </form>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </DropdownMenu>
  );
}
