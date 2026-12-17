import mongoose, { Schema, Document, Model } from "mongoose";

export interface IInvite extends Document {
  inviterId: string;
  channel: "email" | "phone";
  value: string; // Lowercase email or E.164 phone
  tokenHash: string; // SHA-256 hex digest of raw invite token
  expiresAt: Date;
  status: "pending" | "accepted" | "expired";
  acceptedByUserId?: string | null;
  acceptedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const InviteSchema = new Schema<IInvite>(
  {
    inviterId: { type: String, required: true, index: true },
    channel: {
      type: String,
      enum: ["email", "phone"],
      required: true,
    },
    value: { type: String, required: true, trim: true },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    expiresAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ["pending", "accepted", "expired"],
      default: "pending",
      index: true,
    },
    acceptedByUserId: { type: String, default: null },
    acceptedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
  }
);

InviteSchema.index({ channel: 1, value: 1, status: 1 });
InviteSchema.index({ inviterId: 1, channel: 1, value: 1, status: 1 });
InviteSchema.index({ inviterId: 1, createdAt: -1 });

export const Invite: Model<IInvite> =
  (mongoose.models.Invite as Model<IInvite>) ||
  mongoose.model<IInvite>("Invite", InviteSchema);
