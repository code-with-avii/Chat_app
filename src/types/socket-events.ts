export interface MessageReplySnapshot {
  messageId: string;
  sender: string;
  text?: string;
  imageUrl?: string;
}

export interface MessageReaction {
  emoji: string;
  userIds: string[];
}

export interface MessagePayload {
  _id: string;
  conversationId: string;
  sender: string;
  clientMessageId?: string;
  text?: string;
  imageUrl?: string;
  replyTo?: MessageReplySnapshot | null;
  reactions?: MessageReaction[];
  editedAt?: string | Date | null;
  deletedForEveryoneAt?: string | Date | null;
  deliveredTo?: string[];
  readBy: string[];
  status: "sent" | "delivered" | "read";
  createdAt: string | Date;
  updatedAt: string | Date;
}

export interface SendMessagePayload {
  tempId?: string;
  clientId?: string;
  clientMessageId?: string;
  conversationId: string;
  text?: string;
  imageUrl?: string;
  replyToMessageId?: string;
}

export type SendAckResponse =
  | {
      success: true;
      tempId?: string;
      clientId?: string;
      clientMessageId?: string;
      message: MessagePayload;
    }
  | {
      success: false;
      tempId?: string;
      clientId?: string;
      clientMessageId?: string;
      error: string;
    };

export interface ResyncConversationCursor {
  conversationId: string;
  lastMessageId?: string;
}

export interface ResyncRequestPayload {
  conversations: ResyncConversationCursor[];
  limitPerConversation?: number;
}

export interface ResyncConversationResultPayload {
  conversationId: string;
  messages: MessagePayload[];
  hasMore: boolean;
}

export type ResyncAckResponse =
  | { success: true; results: ResyncConversationResultPayload[] }
  | { success: false; error: string };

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

export interface MessageDeliveredPayload {
  conversationId: string;
  userId: string;
  messageIds: string[];
}

export interface MessageReadPayload {
  conversationId: string;
  userId: string;
  lastReadMessageId?: string;
  isGroup?: boolean;
  allMembersRead?: boolean;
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
  lastReadMessageIds?: Record<string, string>;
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

export interface EditMessagePayload {
  conversationId: string;
  messageId: string;
  text: string;
}

export interface MessageEditedEvent {
  conversationId: string;
  messageId: string;
  text: string;
  editedAt: string;
  updatedAt: string;
}

export interface DeleteMessagePayload {
  conversationId: string;
  messageId: string;
  scope: "me" | "everyone";
}

export interface MessageDeletedEvent {
  conversationId: string;
  messageId: string;
  scope: "me" | "everyone";
  deletedForEveryoneAt?: string | null;
}

export interface ReactMessagePayload {
  conversationId: string;
  messageId: string;
  emoji: string;
}

export interface MessageReactedEvent {
  conversationId: string;
  messageId: string;
  reactions: MessageReaction[];
}

export type MessageActionAck =
  | { success: true }
  | { success: false; error: string };

export interface ServerToClientEvents {
  "message:new": (message: MessagePayload) => void;
  "conversation:new": (conversation: ConversationPayload) => void;
  "conversation:created": (conversation: ConversationPayload) => void;
  "typing:start": (payload: TypingPayload) => void;
  "typing:stop": (payload: TypingPayload) => void;
  "presence:update": (payload: PresenceUpdatePayload) => void;
  "presence:snapshot": (payload: PresenceSnapshotPayload) => void;
  "message:delivered": (payload: MessageDeliveredPayload) => void;
  "message:read": (payload: MessageReadPayload) => void;
  "message:edited": (payload: MessageEditedEvent) => void;
  "message:deleted": (payload: MessageDeletedEvent) => void;
  "message:reacted": (payload: MessageReactedEvent) => void;
  "conversation:updated": (payload: ConversationUpdatedPayload) => void;
  "messages:resynced": (payload: { results: ResyncConversationResultPayload[] }) => void;
  error: (err: { message: string; code?: string }) => void;
}

export interface ClientToServerEvents {
  "message:send": (
    payload: SendMessagePayload,
    ack?: (response: SendAckResponse) => void
  ) => void;
  "message:edit": (
    payload: EditMessagePayload,
    ack?: (response: MessageActionAck) => void
  ) => void;
  "message:delete": (
    payload: DeleteMessagePayload,
    ack?: (response: MessageActionAck) => void
  ) => void;
  "message:react": (
    payload: ReactMessagePayload,
    ack?: (response: MessageActionAck) => void
  ) => void;
  "message:delivered": (payload: {
    conversationId: string;
    messageIds?: string[];
  }) => void;
  "message:read": (payload: {
    conversationId: string;
    lastReadMessageId?: string;
  }) => void;
  "typing:start": (payload: { conversationId: string }) => void;
  "typing:stop": (payload: { conversationId: string }) => void;
  "conversation:join": (payload: { conversationId: string }) => void;
  "messages:resync": (
    payload: ResyncRequestPayload,
    ack?: (response: ResyncAckResponse) => void
  ) => void;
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
