import "server-only";
import { betterAuth, type SecondaryStorage } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { emailOTP } from "better-auth/plugins";
import { MongoClient, type Db } from "mongodb";
import { sendOtpEmail } from "@/lib/email";
import { getAllowedOrigins, getServerEnv } from "@/lib/env";
import { getRedisClient, isRedisConfigured } from "@/lib/redis";

type MongoClientWithUri = MongoClient & { _uri?: string };

declare global {
  var _mongoClient: MongoClientWithUri | undefined;
}

function getMongoClient(): MongoClientWithUri {
  const env = getServerEnv({
    requireDatabase: false,
    requireRedisInProduction: false,
    requireAuthSecret: false,
  });
  const uri = env.MONGODB_URI || "mongodb://localhost:27017/chat_app";
  if (!globalThis._mongoClient || globalThis._mongoClient._uri !== uri) {
    const client = new MongoClient(uri, {
      maxPoolSize: env.DB_MAX_POOL_SIZE,
      serverSelectionTimeoutMS: env.DB_SERVER_SELECTION_TIMEOUT_MS,
      socketTimeoutMS: 45_000,
    }) as MongoClientWithUri;
    client._uri = uri;
    globalThis._mongoClient = client;
  }
  return globalThis._mongoClient;
}

const GET_AND_DELETE_LUA = `
local val = redis.call("GET", KEYS[1])
if val then
  redis.call("DEL", KEYS[1])
end
return val
`;

const INCREMENT_FIXED_WINDOW_LUA = `
local count = redis.call("INCR", KEYS[1])
if count == 1 and tonumber(ARGV[1]) > 0 then
  redis.call("EXPIRE", KEYS[1], tonumber(ARGV[1]))
end
return count
`;

function createRedisSecondaryStorage(): SecondaryStorage {
  const prefix = "relay:ba:";
  const getClient = () => {
    const redis = getRedisClient();
    if (!redis) {
      throw new Error("REDIS_URL is required for Better Auth secondaryStorage");
    }
    return redis;
  };

  return {
    async get(key) {
      return getClient().get(`${prefix}${key}`);
    },
    async getAndDelete(key) {
      return getClient().eval(GET_AND_DELETE_LUA, 1, `${prefix}${key}`);
    },
    async increment(key, ttl) {
      const ttlSeconds = Math.max(1, Math.ceil(ttl));
      const result = await getClient().eval(
        INCREMENT_FIXED_WINDOW_LUA,
        1,
        `${prefix}${key}`,
        String(ttlSeconds)
      );
      return Number(result);
    },
    async set(key, value, ttl) {
      if (ttl && ttl > 0) {
        await getClient().set(`${prefix}${key}`, value, "EX", Math.ceil(ttl));
      } else {
        await getClient().set(`${prefix}${key}`, value);
      }
    },
    async delete(key) {
      await getClient().del(`${prefix}${key}`);
    },
  };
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

const useRedisSecondaryStorage = isRedisConfigured();

export const auth = betterAuth({
  database: mongodbAdapter(db),
  ...(useRedisSecondaryStorage
    ? { secondaryStorage: createRedisSecondaryStorage() }
    : {}),
  baseURL:
    process.env.BETTER_AUTH_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined) ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "http://localhost:3000",
  secret: process.env.BETTER_AUTH_SECRET,
  rateLimit: {
    enabled: true,
    storage: useRedisSecondaryStorage ? "secondary-storage" : "database",
  },
  advanced: {
    useSecureCookies: process.env.NODE_ENV === "production",
  },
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
  trustedOrigins: async () => getAllowedOrigins(),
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
