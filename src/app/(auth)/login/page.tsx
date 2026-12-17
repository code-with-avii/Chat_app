import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { EmailForm } from "@/features/auth/components/EmailForm";

export const metadata: Metadata = {
  title: "Get Started | Relay",
  description: "Sign in or create an account with email verification",
};

export default async function LoginPage() {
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

  return (
    <div className="space-y-5">
      <div className="space-y-1 text-center">
        <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          Welcome to Relay
        </h1>
        <p className="text-xs text-muted-foreground sm:text-sm">
          Enter your email and we&apos;ll send you a sign-in code.
        </p>
      </div>

      <EmailForm />
    </div>
  );
}
