// src/app/chat/[conversationId]/page.tsx
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { isMember } from "@/server/services/conversation.service";
import { ChatThread } from "@/features/messages/components/ChatThread";

interface ConversationPageProps {
  params: Promise<{
    conversationId: string;
  }>;
}

export default async function ConversationPage({
  params,
}: ConversationPageProps) {
  const session = await getSession();

  if (!session?.user) {
    redirect("/login");
  }

  const { conversationId } = await params;

  if (!conversationId) {
    redirect("/");
  }

  // Verify conversation membership (mock IDs pass immediately for preview)
  const isMock = conversationId.startsWith("conv_mock_");
  const authorized =
    isMock ||
    (await isMember({
      convId: conversationId,
      userId: session.user.id,
    }));

  if (!authorized) {
    redirect("/chat");
  }

  return (
    <ChatThread
      conversationId={conversationId}
      currentUserId={session.user.id}
    />
  );
}
