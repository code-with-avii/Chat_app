import type { ConversationWithMembers, UserSummary } from "@/server/services/conversation.service";

export async function fetchConversationsApi(): Promise<ConversationWithMembers[]> {
  const res = await fetch("/api/conversations", {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
    },
    cache: "no-store",
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || "Failed to fetch conversations");
  }

  return res.json();
}

export interface CreateConversationInput {
  isGroup?: boolean;
  otherId?: string;
  otherUserId?: string;
  name?: string;
  memberIds?: string[];
}

export interface LookupFoundUser {
  id: string;
  name: string;
  image: string | null;
  username: string | null;
}

export type LookupResult =
  | { found: true; user: LookupFoundUser }
  | {
      found: false;
      inviteable: boolean;
      channel?: "email" | "phone";
      isSelf?: boolean;
    };

export interface CreateInviteResponse {
  success: boolean;
  inviteId: string;
  inviteLink: string;
  whatsappUrl?: string;
  shareText?: string;
  channel: "email" | "phone";
  value: string;
  expiresAt: string;
}

export async function lookupUserApi(
  q: string,
  signal?: AbortSignal
): Promise<LookupResult> {
  const res = await fetch(`/api/users/lookup?q=${encodeURIComponent(q)}`, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
    },
    cache: "no-store",
    signal,
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || "Failed to lookup user");
  }

  return res.json();
}

export async function createInviteApi(
  channel: "email" | "phone",
  value: string
): Promise<CreateInviteResponse> {
  const res = await fetch("/api/invites", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ channel, value }),
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    const err = new Error(errorData.error || "Failed to create invite") as Error & {
      alreadyRegistered?: boolean;
      code?: string;
    };
    err.alreadyRegistered = Boolean(errorData.alreadyRegistered);
    err.code = errorData.code;
    throw err;
  }

  return res.json();
}

export async function createConversationApi(
  data: CreateConversationInput
): Promise<ConversationWithMembers> {
  const res = await fetch("/api/conversations", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || "Failed to create conversation");
  }

  return res.json();
}

export async function searchUsersApi(query: string): Promise<UserSummary[]> {
  const res = await fetch(`/api/conversations?q=${encodeURIComponent(query)}`, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
    },
    cache: "no-store",
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || "Failed to search users");
  }

  return res.json();
}
