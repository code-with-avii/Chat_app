export interface MessagePayload {
  _id: string;
  conversationId: string;
  sender: string;
  text?: string;
  imageUrl?: string;
  readBy: string[];
  status: "sent" | "delivered" | "read";
  createdAt: string | Date;
  updatedAt: string | Date;
}

export interface SendMessagePayload {
  tempId?: string;
  clientId?: string;
  conversationId: string;
  text?: string;
  imageUrl?: string;
}

export type SendAckResponse =
  | { success: true; tempId?: string; clientId?: string; message: MessagePayload }
  | { success: false; tempId?: string; clientId?: string; error: string };

export interface TypingPayload {
  conversationId: string;
  userId: string;
  username?: string;
}

export interface PresenceUpdatePayload {
  userId: string;
  status: "online" | "offline";
  lastSeen?: string | Date;
}

export interface PresenceSnapshotPayload {
  onlineUserIds: string[];
}

export interface MessageReadPayload {
  conversationId: string;
  userId: string;
}

export interface ConversationPayload {
  _id: string;
  members: string[];
  isGroup: boolean;
  name?: string;
  directKey?: string;
  lastMessage?: {
    text?: string;
    imageUrl?: string;
    sender: string;
    createdAt: string | Date;
  } | null;
  unreadCounts?: Record<string, number>;
  memberUsers: Array<{
    id: string;
    name: string;
    email: string;
    image?: string | null;
    username?: string | null;
  }>;
  unreadCount: number;
  createdAt: string | Date;
  updatedAt: string | Date;
}

export interface ConversationUpdatedPayload {
  conversationId: string;
  lastMessage?: {
    text?: string;
    imageUrl?: string;
    sender: string;
    createdAt: string | Date;
  } | null;
  unreadCounts?: Record<string, number>;
}

export interface ServerToClientEvents {
  "message:new": (message: MessagePayload) => void;
  "conversation:new": (conversation: ConversationPayload) => void;
  "conversation:created": (conversation: ConversationPayload) => void;
  "typing:start": (payload: TypingPayload) => void;
  "typing:stop": (payload: TypingPayload) => void;
  "presence:update": (payload: PresenceUpdatePayload) => void;
  "presence:snapshot": (payload: PresenceSnapshotPayload) => void;
  "message:read": (payload: MessageReadPayload) => void;
  "conversation:updated": (payload: ConversationUpdatedPayload) => void;
  error: (err: { message: string; code?: string }) => void;
}

export interface ClientToServerEvents {
  "message:send": (
    payload: SendMessagePayload,
    ack?: (response: SendAckResponse) => void
  ) => void;
  "message:read": (payload: { conversationId: string }) => void;
  "typing:start": (payload: { conversationId: string }) => void;
  "typing:stop": (payload: { conversationId: string }) => void;
  "conversation:join": (payload: { conversationId: string }) => void;
}

export interface InterServerEvents {
  ping: () => void;
}

export interface SocketUser {
  id: string;
  name: string;
  email: string;
  image?: string | null;
  username?: string | null;
}

export interface SocketData {
  user: SocketUser;
  session: {
    id: string;
    userId: string;
    expiresAt: Date;
  };
}
