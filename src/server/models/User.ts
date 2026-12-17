import mongoose, { Schema, Document, Model } from "mongoose";

export interface IUser extends Document {
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string | null;
  username?: string | null;
  bio?: string | null;
  onboarded?: boolean;
  phone?: string | null;
  phoneVerified?: boolean;
  discoverableByEmail?: boolean;
  discoverableByPhone?: boolean;
  blockedUsers?: string[];
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    name: { type: String, required: true },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    emailVerified: { type: Boolean, default: false },
    image: { type: String, default: null },
    username: { type: String, trim: true, sparse: true },
    bio: { type: String, trim: true },
    onboarded: { type: Boolean, default: false },
    phone: {
      type: String,
      sparse: true,
      unique: true,
      trim: true,
      index: true,
    },
    phoneVerified: { type: Boolean, default: false },
    discoverableByEmail: { type: Boolean, default: true },
    discoverableByPhone: { type: Boolean, default: true },
    blockedUsers: { type: [String], default: [] },
  },
  {
    collection: "user",
    timestamps: true,
  }
);

// Pre-save hook: lowercase email
UserSchema.pre("save", function (this: IUser) {
  if (this.email) {
    this.email = this.email.toLowerCase().trim();
  }
});

export const User: Model<IUser> =
  (mongoose.models.User as Model<IUser>) ||
  mongoose.model<IUser>("User", UserSchema);
