"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Loader2 } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import {
  getInviteRef,
  isValidInviteRefToken,
  saveInviteRef,
} from "@/features/auth/invite-ref";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Button } from "@/components/ui/button";

export function OtpForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const email = searchParams.get("email") || "";
  const next = searchParams.get("next");
  const refFromUrl = searchParams.get("ref");

  React.useEffect(() => {
    if (isValidInviteRefToken(refFromUrl)) {
      saveInviteRef(refFromUrl);
    }
  }, [refFromUrl]);

  const [otp, setOtp] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [isVerifying, setIsVerifying] = React.useState(false);
  const [countdown, setCountdown] = React.useState(30);
  const [isResending, setIsResending] = React.useState(false);

  // Countdown timer for resend cooldown
  React.useEffect(() => {
    if (countdown <= 0) return;
    const interval = setInterval(() => {
      setCountdown((prev) => prev - 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [countdown]);

  // Safe next param
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : null;

  const handleVerify = React.useCallback(
    async (codeToVerify: string) => {
      if (!email) {
        setError("Email is missing. Please go back and enter your email again.");
        return;
      }

      if (codeToVerify.length !== 6) return;

      setIsVerifying(true);
      setError(null);

      try {
        const res = await authClient.signIn.emailOtp({
          email,
          otp: codeToVerify,
        });

        if (res?.error) {
          setError(res.error.message || "Invalid or expired verification code. Please try again.");
          toast.error("Invalid verification code");
          setIsVerifying(false);
          return;
        }

        toast.success("Verified successfully!");

        // Check if user is already onboarded
        const sessionRes = await authClient.getSession();
        const user = sessionRes?.data?.user as { onboarded?: boolean } | undefined;
        const activeRef = isValidInviteRefToken(refFromUrl)
          ? refFromUrl
          : getInviteRef();

        if (user && user.onboarded === true) {
          if (activeRef) {
            await fetch("/api/invites/accept", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ token: activeRef }),
            }).catch(() => undefined);
          }
          router.push(safeNext || "/chat");
        } else {
          const onboardingParams = new URLSearchParams();
          if (safeNext) onboardingParams.set("next", safeNext);
          if (activeRef) onboardingParams.set("ref", activeRef);
          const qs = onboardingParams.toString();
          router.push(qs ? `/onboarding?${qs}` : "/onboarding");
        }
        router.refresh();
      } catch (err: unknown) {
        const e = err as { message?: string };
        setError(e.message || "An unexpected error occurred during verification.");
        setIsVerifying(false);
      }
    },
    [email, refFromUrl, router, safeNext, setError, setIsVerifying]
  );

  const handleOtpChange = (value: string) => {
    setOtp(value);
    if (error) setError(null);
    if (value.length === 6) {
      handleVerify(value);
    }
  };

  const handleResend = async () => {
    if (countdown > 0 || isResending || !email) return;

    try {
      setIsResending(true);
      setError(null);

      const res = await authClient.emailOtp.sendVerificationOtp({
        email,
        type: "sign-in",
      });

      if (res?.error) {
        toast.error(res.error.message || "Failed to resend code");
        return;
      }

      toast.success("New verification code sent!");
      setCountdown(30);
      setOtp("");
    } catch (err: unknown) {
      const e = err as { message?: string };
      toast.error(e.message || "Failed to resend code");
    } finally {
      setIsResending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex justify-center">
          <InputOTP
            maxLength={6}
            value={otp}
            onChange={handleOtpChange}
            disabled={isVerifying}
            autoFocus
          >
            <InputOTPGroup>
              <InputOTPSlot index={0} />
              <InputOTPSlot index={1} />
              <InputOTPSlot index={2} />
              <InputOTPSlot index={3} />
              <InputOTPSlot index={4} />
              <InputOTPSlot index={5} />
            </InputOTPGroup>
          </InputOTP>
        </div>

        {error && (
          <p
            role="alert"
            aria-live="assertive"
            className="text-xs text-center text-destructive font-medium"
          >
            {error}
          </p>
        )}

        {isVerifying && (
          <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground pt-1">
            <Loader2 className="size-3.5 animate-spin" />
            <span>Verifying code...</span>
          </div>
        )}
      </div>

      <div className="flex flex-col items-center gap-3 pt-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={countdown > 0 || isResending || isVerifying}
          onClick={handleResend}
          className="text-xs text-muted-foreground hover:text-foreground"
        >
          {isResending ? (
            <>
              <Loader2 className="size-3 animate-spin mr-1.5" />
              Sending...
            </>
          ) : countdown > 0 ? (
            `Resend code in ${countdown}s`
          ) : (
            "Resend code"
          )}
        </Button>

        <Link
          href={`/login${safeNext ? `?next=${encodeURIComponent(safeNext)}` : ""}`}
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="size-3.5" />
          <span>Use a different email</span>
        </Link>
      </div>
    </div>
  );
}
