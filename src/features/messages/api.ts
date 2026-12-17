import type { IMessage } from "@/server/models/Message";
import type { PaginatedMessages } from "@/server/services/message.service";

export async function fetchMessagesApi(
  conversationId: string,
  cursor?: string,
  limit = 30
): Promise<PaginatedMessages> {
  const params = new URLSearchParams();
  if (cursor) params.set("cursor", cursor);
  params.set("limit", limit.toString());

  const res = await fetch(
    `/api/conversations/${conversationId}/messages?${params.toString()}`,
    {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      cache: "no-store",
    }
  );

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || "Failed to fetch messages");
  }

  return res.json();
}

export async function sendMessageApi(
  conversationId: string,
  data: { text?: string; imageUrl?: string }
): Promise<IMessage> {
  const res = await fetch(`/api/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || "Failed to send message");
  }

  return res.json();
}
