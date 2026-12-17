// src/app/chat/page.tsx
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { ChatThread } from "@/features/messages/components/ChatThread";

export default async function ChatIndexPage() {
  const session = await getSession();

  if (!session?.user) {
    redirect("/login");
  }

  return (
    <ChatThread
      conversationId={null}
      currentUserId={session.user.id}
    />
  );
}
