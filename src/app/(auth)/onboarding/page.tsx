import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { OnboardingForm } from "@/features/auth/components/OnboardingForm";

export const metadata: Metadata = {
  title: "Complete Profile | Relay",
  description: "Set up your display name and avatar",
};

export default async function OnboardingPage() {
  const session = await getSession();

  // Unauthenticated users cannot access onboarding
  if (!session?.user) {
    redirect("/login");
  }

  // Already onboarded users go directly to chat
  const user = session.user as { onboarded?: boolean; email?: string; name?: string };
  if (user.onboarded === true) {
    redirect("/chat");
  }

  return (
    <div className="space-y-5">
      <div className="space-y-1 text-center">
        <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          Complete your profile
        </h1>
        <p className="text-xs text-muted-foreground sm:text-sm">
          Choose a display name and optional photo so others can recognize you.
        </p>
      </div>

      <OnboardingForm
        initialEmail={user.email}
        initialName={user.name && user.name !== user.email ? user.name : ""}
      />
    </div>
  );
}
