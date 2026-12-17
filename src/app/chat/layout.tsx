// src/app/chat/layout.tsx
import React from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { ChatSidebar } from "@/features/conversations/components/ChatSidebar";

export default async function ChatLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSession();

  if (!session?.user) {
    redirect("/login");
  }

  const user = session.user as { onboarded?: boolean };
  if (user.onboarded === false) {
    redirect("/onboarding");
  }

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background">
      <ChatSidebar sessionUser={session.user} />
      <main className="flex-1 flex flex-col min-w-0 h-full overflow-hidden relative">
        {children}
      </main>
    </div>
  );
}
