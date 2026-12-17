import mongoose, { Schema, Document, Model } from "mongoose";

export type MessageStatus = "sent" | "delivered" | "read";

export interface IMessageReplySnapshot {
  messageId: string;
  sender: string;
  text?: string;
  imageUrl?: string;
}

export interface IMessageReaction {
  emoji: string;
  userIds: string[];
}

export interface IMessage extends Document {
  conversationId: mongoose.Types.ObjectId;
  sender: string; // Better Auth user ID
  clientMessageId?: string; // Client-generated idempotency key to deduplicate retries
  text?: string;
  imageUrl?: string;
  replyTo?: IMessageReplySnapshot | null;
  reactions: IMessageReaction[];
  editedAt?: Date | null;
  deletedForEveryoneAt?: Date | null;
  deletedFor: string[];
  deliveredTo: string[]; // List of member IDs to whom the message was delivered
  readBy: string[]; // List of member IDs who have read the message
  status: MessageStatus;
  createdAt: Date;
  updatedAt: Date;
}

const ReplySnapshotSchema = new Schema<IMessageReplySnapshot>(
  {
    messageId: { type: String, required: true },
    sender: { type: String, required: true },
    text: { type: String, trim: true },
    imageUrl: { type: String, trim: true },
  },
  { _id: false }
);

const ReactionSchema = new Schema<IMessageReaction>(
  {
    emoji: { type: String, required: true, trim: true },
    userIds: { type: [String], default: [] },
  },
  { _id: false }
);

const MessageSchema = new Schema<IMessage>(
  {
    conversationId: {
      type: Schema.Types.ObjectId,
      ref: "Conversation",
      required: true,
    },
    sender: {
      type: String,
      required: true,
      index: true,
    },
    clientMessageId: {
      type: String,
      trim: true,
    },
    text: {
      type: String,
      trim: true,
    },
    imageUrl: {
      type: String,
      trim: true,
    },
    replyTo: {
      type: ReplySnapshotSchema,
      default: null,
    },
    reactions: {
      type: [ReactionSchema],
      default: [],
    },
    editedAt: {
      type: Date,
      default: null,
    },
    deletedForEveryoneAt: {
      type: Date,
      default: null,
    },
    deletedFor: {
      type: [String],
      default: [],
    },
    deliveredTo: {
      type: [String],
      default: [],
    },
    readBy: {
      type: [String],
      default: [],
    },
    status: {
      type: String,
      enum: ["sent", "delivered", "read"],
      default: "sent",
    },
  },
  {
    timestamps: true,
  }
);

// Compound index for cursor-based message pagination per conversation (_id is monotonically ordered)
MessageSchema.index({ conversationId: 1, _id: -1 });

// Unique partial index to prevent duplicate messages on client retries with the same clientMessageId
MessageSchema.index(
  { conversationId: 1, sender: 1, clientMessageId: 1 },
  {
    unique: true,
    partialFilterExpression: { clientMessageId: { $type: "string" } },
  }
);

export const Message: Model<IMessage> =
  (mongoose.models.Message as Model<IMessage>) ||
  mongoose.model<IMessage>("Message", MessageSchema);
