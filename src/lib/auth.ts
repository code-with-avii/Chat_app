import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { emailOTP } from "better-auth/plugins";
import { MongoClient, type Db } from "mongodb";
import { sendOtpEmail } from "@/lib/email";

type MongoClientWithUri = MongoClient & { _uri?: string };

declare global {
  var _mongoClient: MongoClientWithUri | undefined;
}

function getMongoClient(): MongoClientWithUri {
  const uri = process.env.MONGODB_URI || "mongodb://localhost:27017/chat_app";
  if (!globalThis._mongoClient || globalThis._mongoClient._uri !== uri) {
    const client = new MongoClient(uri) as MongoClientWithUri;
    client._uri = uri;
    globalThis._mongoClient = client;
  }
  return globalThis._mongoClient;
}

export async function closeAuthMongoClient(): Promise<void> {
  if (globalThis._mongoClient) {
    const client = globalThis._mongoClient;
    globalThis._mongoClient = undefined;
    await client.close();
  }
}

const db = new Proxy({} as Db, {
  get(_target, prop, receiver) {
    const realDb = getMongoClient().db();
    const value = Reflect.get(realDb, prop, receiver);
    if (typeof value === "function") {
      return value.bind(realDb);
    }
    return value;
  },
});

export const auth = betterAuth({
  database: mongodbAdapter(db),
  baseURL:
    process.env.BETTER_AUTH_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "http://localhost:3000",
  secret: process.env.BETTER_AUTH_SECRET,
  emailAndPassword: {
    enabled: true,
  },
  plugins: [
    emailOTP({
      async sendVerificationOTP({ email, otp }) {
        await sendOtpEmail(email, otp);
      },
      otpLength: 6,
      expiresIn: 600, // 10 minutes expiry
      allowedAttempts: 5, // max 5 attempts
      disableSignUp: false, // auto sign-up for new emails
      rateLimit: {
        window: 60, // 60s cooldown window
        max: 3,
      },
    }),
  ],
  socialProviders: {
    ...(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET
      ? {
          github: {
            clientId: process.env.GITHUB_CLIENT_ID,
            clientSecret: process.env.GITHUB_CLIENT_SECRET,
          },
        }
      : {}),
    ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ? {
          google: {
            clientId: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          },
        }
      : {}),
  },
  session: {
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60, // 5 minutes cache
    },
  },
  trustedOrigins: [
    process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
  ],
  user: {
    additionalFields: {
      username: {
        type: "string",
        required: false,
        input: true,
      },
      bio: {
        type: "string",
        required: false,
        input: true,
      },
      onboarded: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: true,
      },
      phone: {
        type: "string",
        required: false,
        input: true,
      },
      phoneVerified: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: true,
      },
      discoverableByEmail: {
        type: "boolean",
        required: false,
        defaultValue: true,
        input: true,
      },
      discoverableByPhone: {
        type: "boolean",
        required: false,
        defaultValue: true,
        input: true,
      },
    },
  },
});

export type Session = typeof auth.$Infer.Session;
export type User = typeof auth.$Infer.Session.user;
