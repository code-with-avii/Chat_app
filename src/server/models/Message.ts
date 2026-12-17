import mongoose, { Schema, Document, Model } from "mongoose";

export type MessageStatus = "sent" | "delivered" | "read";

export interface IMessage extends Document {
  conversationId: mongoose.Types.ObjectId;
  sender: string; // Better Auth user ID
  text?: string;
  imageUrl?: string;
  readBy: string[]; // List of member IDs who have read the message
  status: MessageStatus;
  createdAt: Date;
  updatedAt: Date;
}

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
    text: {
      type: String,
      trim: true,
    },
    imageUrl: {
      type: String,
      trim: true,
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

export const Message: Model<IMessage> =
  (mongoose.models.Message as Model<IMessage>) ||
  mongoose.model<IMessage>("Message", MessageSchema);
