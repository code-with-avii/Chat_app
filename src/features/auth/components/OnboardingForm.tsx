"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { toast } from "sonner";
import { Camera, CheckCircle2, Loader2, ArrowRight, Phone } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import {
  clearInviteRef,
  getInviteRef,
  isValidInviteRefToken,
} from "@/features/auth/invite-ref";
import { useCloudinaryUpload } from "@/features/messages/hooks/useCloudinaryUpload";

const onboardingSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Display name must be at least 2 characters")
    .max(40, "Display name cannot exceed 40 characters"),
});

type OnboardingFormValues = z.infer<typeof onboardingSchema>;

interface OnboardingFormProps {
  initialEmail?: string;
  initialName?: string;
}

export function OnboardingForm({ initialEmail, initialName }: OnboardingFormProps) {
  const searchParams = useSearchParams();
  const next = searchParams.get("next");
  const refFromUrl = searchParams.get("ref");

  const [name, setName] = React.useState(initialName || "");
  const [avatarUrl, setAvatarUrl] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [phoneInput, setPhoneInput] = React.useState("");
  const [phoneOtpCode, setPhoneOtpCode] = React.useState("");
  const [phoneCodeSent, setPhoneCodeSent] = React.useState(false);
  const [verifiedPhone, setVerifiedPhone] = React.useState<string | null>(null);
  const [isPhoneBusy, setIsPhoneBusy] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const { upload, isUploading, progress } = useCloudinaryUpload();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<OnboardingFormValues>({
    resolver: zodResolver(onboardingSchema),
    defaultValues: {
      name: initialName || "",
    },
  });

  const initials = name
    ? name
        .trim()
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : "U";

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const result = await upload(file);
      if (result?.url) {
        setAvatarUrl(result.url);
        toast.success("Photo uploaded successfully!");
      }
    } catch {
      toast.error("Failed to upload avatar");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleRequestPhoneCode = async () => {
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
      setPhoneCodeSent(true);
      toast.success("Verification code sent to your email!");
    } catch (err: unknown) {
      toast.error((err as Error).message || "Failed to send verification code");
    } finally {
      setIsPhoneBusy(false);
    }
  };

  const handleVerifyPhoneCode = async () => {
    if (!phoneInput.trim() || phoneOtpCode.trim().length !== 6 || isPhoneBusy) return;
    setIsPhoneBusy(true);
    try {
      const res = await fetch("/api/user/phone/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: phoneInput.trim(),
          code: phoneOtpCode.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Invalid verification code");
      }
      setVerifiedPhone(data.phone);
      setPhoneCodeSent(false);
      setPhoneOtpCode("");
      toast.success("Mobile number verified!");
    } catch (err: unknown) {
      toast.error((err as Error).message || "Failed to verify mobile number");
    } finally {
      setIsPhoneBusy(false);
    }
  };

  const onSubmit = async (values: OnboardingFormValues) => {
    setIsSubmitting(true);
    try {
      const inviteToken = isValidInviteRefToken(refFromUrl)
        ? refFromUrl
        : getInviteRef();

      const response = await fetch("/api/user/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: values.name.trim(),
          image: avatarUrl,
          ...(inviteToken ? { inviteToken } : {}),
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to update profile");
      }

      clearInviteRef();

      // Bust session cookie cache so server layouts immediately recognize onboarded: true
      try {
        await authClient.getSession({ query: { disableCookieCache: true } });
      } catch (sessionErr) {
        console.warn("Session cache refresh warning:", sessionErr);
      }

      toast.success("Profile complete! Welcome to Relay.");

      // Validate same-origin path: must start with "/" and not "//" or "/\"
      const safeTarget =
        next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\")
          ? next
          : "/chat";

      window.location.assign(safeTarget);
    } catch (err: unknown) {
      const error = err as { message?: string };
      toast.error(error.message || "Failed to save profile");
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
      {/* Avatar Picker */}
      <div className="flex flex-col items-center gap-3">
        <div className="relative group">
          <Avatar className="size-24 border-2 border-border shadow-sm">
            {avatarUrl && <AvatarImage src={avatarUrl} alt="Avatar preview" />}
            <AvatarFallback className="bg-primary/10 text-primary font-bold text-xl">
              {initials}
            </AvatarFallback>
          </Avatar>

          <button
            type="button"
            disabled={isUploading || isSubmitting}
            onClick={() => fileInputRef.current?.click()}
            className="absolute bottom-0 right-0 size-8 rounded-full bg-[#2B44FF] text-white flex items-center justify-center shadow-md hover:bg-[#2339D6] transition-colors focus:outline-none focus:ring-2 focus:ring-ring"
            aria-label="Upload profile picture"
          >
            {isUploading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Camera className="size-4" />
            )}
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={handleFileChange}
            className="hidden"
            aria-hidden="true"
          />
        </div>

        <p className="text-xs text-muted-foreground">
          {isUploading ? `Uploading photo (${progress}%)...` : "Optional profile photo"}
        </p>
      </div>

      {/* Display Name Input */}
      <div className="space-y-2">
        <Label htmlFor="name" className="text-sm font-medium">
          Display name <span className="text-destructive">*</span>
        </Label>
        <Input
          id="name"
          placeholder="e.g. Alex Morgan"
          autoComplete="name"
          autoFocus
          disabled={isSubmitting}
          className="h-11"
          aria-invalid={!!errors.name}
          aria-describedby={errors.name ? "name-error" : undefined}
          {...register("name", {
            onChange: (e) => setName(e.target.value),
          })}
        />
        {errors.name && (
          <p
            id="name-error"
            role="alert"
            aria-live="polite"
            className="text-xs text-destructive font-medium"
          >
            {errors.name.message}
          </p>
        )}
      </div>

      {initialEmail && (
        <div className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground flex items-center justify-between">
          <span>Signed in as:</span>
          <span className="font-medium text-foreground truncate max-w-[200px]">
            {initialEmail}
          </span>
        </div>
      )}

      {/* Optional Mobile Number Verification */}
      <div className="space-y-2.5 rounded-xl border border-border/70 bg-muted/25 p-3.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="onboarding-phone" className="text-xs font-medium flex items-center gap-1.5">
            <Phone className="size-3.5 text-muted-foreground" />
            Mobile number <span className="text-muted-foreground font-normal">(optional)</span>
          </Label>
          {verifiedPhone && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1FB57A]">
              <CheckCircle2 className="size-3.5" />
              Verified
            </span>
          )}
        </div>

        {verifiedPhone ? (
          <p className="text-xs text-foreground font-medium">{verifiedPhone}</p>
        ) : (
          <>
            <div className="flex gap-2">
              <Input
                id="onboarding-phone"
                type="tel"
                placeholder="+1 415 555 2671"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                disabled={isPhoneBusy || isSubmitting}
                className="h-9 text-sm"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleRequestPhoneCode}
                disabled={isPhoneBusy || isSubmitting || !phoneInput.trim()}
                className="shrink-0 h-9"
              >
                {phoneCodeSent ? "Resend" : "Verify"}
              </Button>
            </div>

            {phoneCodeSent && (
              <div className="flex gap-2 pt-1">
                <Input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="6-digit code"
                  value={phoneOtpCode}
                  onChange={(e) => setPhoneOtpCode(e.target.value)}
                  disabled={isPhoneBusy || isSubmitting}
                  className="h-9 text-sm"
                />
                <Button
                  type="button"
                  size="sm"
                  onClick={handleVerifyPhoneCode}
                  disabled={
                    isPhoneBusy ||
                    isSubmitting ||
                    phoneOtpCode.trim().length !== 6
                  }
                  className="shrink-0 h-9"
                >
                  Confirm
                </Button>
              </div>
            )}

            <p className="text-[11px] text-muted-foreground">
              Verify your mobile number so contacts who have your number can find you and pending phone invites connect automatically.
            </p>
          </>
        )}
      </div>

      <Button
        type="submit"
        disabled={isSubmitting || isUploading}
        className="w-full h-11 bg-[#2B44FF] hover:bg-[#2339D6] text-white font-medium"
      >
        {isSubmitting ? (
          <>
            <Loader2 className="size-4 animate-spin mr-2" />
            Finishing setup...
          </>
        ) : (
          <>
            Enter Relay
            <ArrowRight className="size-4 ml-2" />
          </>
        )}
      </Button>
    </form>
  );
}
