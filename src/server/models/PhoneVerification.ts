import mongoose, { Schema, Document, Model } from "mongoose";

export interface IPhoneVerification extends Document {
  userId: string;
  phone: string; // E.164 normalized
  codeHash: string; // SHA-256 hex digest of 6-digit OTP
  attempts: number;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PhoneVerificationSchema = new Schema<IPhoneVerification>(
  {
    userId: { type: String, required: true, index: true },
    phone: { type: String, required: true, trim: true },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  {
    timestamps: true,
  }
);

PhoneVerificationSchema.index({ userId: 1, phone: 1 }, { unique: true });
PhoneVerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const PhoneVerification: Model<IPhoneVerification> =
  (mongoose.models.PhoneVerification as Model<IPhoneVerification>) ||
  mongoose.model<IPhoneVerification>("PhoneVerification", PhoneVerificationSchema);
