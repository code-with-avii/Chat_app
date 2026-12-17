import mongoose, { Schema, Document, Model } from "mongoose";

export interface ILastMessageSnapshot {
  text?: string;
  imageUrl?: string;
  sender: string;
  createdAt: Date;
}

export interface IConversation extends Document {
  members: string[]; // Better Auth user IDs
  isGroup: boolean;
  name?: string;
  directKey?: string; // Sorted "[userId1, userId2].sort().join(':')" for 1-on-1 uniqueness guard
  lastMessage?: ILastMessageSnapshot;
  unreadCounts: Map<string, number>; // Member ID -> unread count
  lastReadMessageIds: Map<string, string>; // Member ID -> last read message ID
  createdAt: Date;
  updatedAt: Date;
}

const LastMessageSnapshotSchema = new Schema<ILastMessageSnapshot>(
  {
    text: { type: String, trim: true },
    imageUrl: { type: String, trim: true },
    sender: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const ConversationSchema = new Schema<IConversation>(
  {
    members: {
      type: [String],
      required: true,
      validate: {
        validator: (v: string[]) => Array.isArray(v) && v.length >= 2,
        message: "A conversation must have at least 2 members",
      },
    },
    isGroup: {
      type: Boolean,
      default: false,
    },
    name: {
      type: String,
      trim: true,
    },
    directKey: {
      type: String,
    },
    lastMessage: {
      type: LastMessageSnapshotSchema,
      default: null,
    },
    unreadCounts: {
      type: Map,
      of: Number,
      default: {},
    },
    lastReadMessageIds: {
      type: Map,
      of: String,
      default: {},
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
ConversationSchema.index({ members: 1, updatedAt: -1 });
ConversationSchema.index({ directKey: 1 }, { unique: true, sparse: true });

export const Conversation: Model<IConversation> =
  (mongoose.models.Conversation as Model<IConversation>) ||
  mongoose.model<IConversation>("Conversation", ConversationSchema);
