"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { toast } from "sonner";
import { Camera, Loader2, ArrowRight } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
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

  const [name, setName] = React.useState(initialName || "");
  const [avatarUrl, setAvatarUrl] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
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

  const onSubmit = async (values: OnboardingFormValues) => {
    setIsSubmitting(true);
    try {
      const response = await fetch("/api/user/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: values.name.trim(),
          image: avatarUrl,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to update profile");
      }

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
