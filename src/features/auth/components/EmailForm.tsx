"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { toast } from "sonner";
import { Mail, Loader2, ArrowRight } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { isValidInviteRefToken, saveInviteRef } from "@/features/auth/invite-ref";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const emailSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Email is required")
    .email("Please enter a valid email address"),
});

type EmailFormValues = z.infer<typeof emailSchema>;

export function EmailForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = React.useTransition();
  const next = searchParams.get("next");
  const refToken = searchParams.get("ref");

  React.useEffect(() => {
    if (isValidInviteRefToken(refToken)) {
      saveInviteRef(refToken);
    }
  }, [refToken]);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<EmailFormValues>({
    resolver: zodResolver(emailSchema),
    defaultValues: {
      email: "",
    },
  });

  const onSubmit = (values: EmailFormValues) => {
    startTransition(async () => {
      try {
        const email = values.email.trim().toLowerCase();

        // Send OTP verification code
        const res = await authClient.emailOtp.sendVerificationOtp({
          email,
          type: "sign-in",
        });

        if (res?.error) {
          toast.error(res.error.message || "Failed to send verification code. Please try again.");
          return;
        }

        toast.success("Verification code sent! Please check your email.");
        const nextParam = next && next.startsWith("/") && !next.startsWith("//")
          ? `&next=${encodeURIComponent(next)}`
          : "";
        const refParam = isValidInviteRefToken(refToken)
          ? `&ref=${encodeURIComponent(refToken)}`
          : "";
        router.push(`/verify?email=${encodeURIComponent(email)}${nextParam}${refParam}`);
      } catch (err: unknown) {
        const error = err as { message?: string };
        toast.error(error.message || "An unexpected error occurred while sending the code.");
      }
    });
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      <div className="space-y-2">
        <Label htmlFor="email" className="text-sm font-medium">
          Email address
        </Label>
        <div className="relative">
          <Mail
            className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none"
            aria-hidden="true"
          />
          <Input
            id="email"
            type="email"
            placeholder="name@example.com"
            autoComplete="email"
            autoFocus
            disabled={isPending}
            className="pl-9 h-11"
            aria-invalid={!!errors.email}
            aria-describedby={errors.email ? "email-error" : undefined}
            {...register("email")}
          />
        </div>
        {errors.email && (
          <p
            id="email-error"
            role="alert"
            aria-live="polite"
            className="text-xs text-destructive font-medium"
          >
            {errors.email.message}
          </p>
        )}
      </div>

      <Button type="submit" disabled={isPending} className="w-full h-11 bg-[#2B44FF] hover:bg-[#2339D6] text-white">
        {isPending ? (
          <>
            <Loader2 className="size-4 animate-spin mr-2" aria-hidden="true" />
            Sending code...
          </>
        ) : (
          <>
            Continue
            <ArrowRight className="size-4 ml-2" aria-hidden="true" />
          </>
        )}
      </Button>

      <p className="text-xs text-center text-muted-foreground">
        Enter your email and we&apos;ll send you a sign-in code.
      </p>
    </form>
  );
}
