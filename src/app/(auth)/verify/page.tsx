import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { getSession } from "@/lib/session";
import { OtpForm } from "@/features/auth/components/OtpForm";

export const metadata: Metadata = {
  title: "Verify Code | Relay",
  description: "Enter your 6-digit verification code",
};

interface VerifyPageProps {
  searchParams: Promise<{ email?: string; next?: string }>;
}

export default async function VerifyPage({ searchParams }: VerifyPageProps) {
  const session = await getSession();

  // If user is already authenticated
  if (session?.user) {
    const user = session.user as { onboarded?: boolean };
    if (user.onboarded === true) {
      redirect("/chat");
    } else {
      redirect("/onboarding");
    }
  }

  const { email } = await searchParams;

  return (
    <div className="space-y-6">
      <div className="flex flex-col items-center text-center space-y-2">
        <div className="size-12 rounded-2xl bg-[#2B44FF]/10 text-[#2B44FF] flex items-center justify-center mb-1">
          <ShieldCheck className="size-6" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          Enter verification code
        </h1>
        <p className="text-xs text-muted-foreground max-w-xs sm:text-sm">
          {email ? (
            <>
              We sent a 6-digit code to{" "}
              <strong className="text-foreground font-semibold">{email}</strong>
            </>
          ) : (
            "We sent a 6-digit code to your email."
          )}
        </p>
      </div>

      <OtpForm />
    </div>
  );
}
