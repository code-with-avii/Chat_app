import { describe, expect, it } from "vitest";
import {
  clientEnvSchema,
  getAllowedOrigins,
  validateServerEnv,
} from "../env";

describe("env validation", () => {
  it("parses valid client env vars with defaults", () => {
    const parsed = clientEnvSchema.parse({
      NEXT_PUBLIC_APP_URL: "https://chat.example.com",
      NEXT_PUBLIC_REALTIME_URL: "",
      NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: "demo-cloud",
    });

    expect(parsed.NEXT_PUBLIC_APP_URL).toBe("https://chat.example.com");
    expect(parsed.NEXT_PUBLIC_REALTIME_URL).toBeUndefined();
    expect(parsed.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME).toBe("demo-cloud");
  });

  it("rejects invalid client URLs", () => {
    expect(() =>
      clientEnvSchema.parse({
        NEXT_PUBLIC_REALTIME_URL: "not-a-url",
      })
    ).toThrow();
  });

  it("fails fast in production runtime when REDIS_URL is missing", () => {
    expect(() =>
      validateServerEnv({
        NODE_ENV: "production",
        MONGODB_URI: "mongodb+srv://user:pass@cluster.mongodb.net/chat",
        BETTER_AUTH_SECRET: "a_very_long_production_secret_over_32_characters",
      })
    ).toThrow(/REDIS_URL/);
  });

  it("allows missing REDIS_URL during Next build phase", () => {
    const env = validateServerEnv({
      NODE_ENV: "production",
      NEXT_PHASE: "phase-production-build",
    });

    expect(env.NODE_ENV).toBe("production");
    expect(env.DB_MAX_POOL_SIZE).toBe(5);
  });

  it("passes production validation when required vars are present", () => {
    const env = validateServerEnv({
      NODE_ENV: "production",
      MONGODB_URI: "mongodb+srv://user:pass@cluster.mongodb.net/chat",
      REDIS_URL: "rediss://default:secret@upstash.io:6379",
      BETTER_AUTH_SECRET: "a_very_long_production_secret_over_32_characters",
      NEXT_PUBLIC_APP_URL: "https://relay.vercel.app",
      NEXT_PUBLIC_REALTIME_URL: "https://realtime.relay.app",
    });

    expect(env.REALTIME_PORT).toBe(3001);
    expect(env.SOCKET_TOKEN_TTL_SECONDS).toBe(120);
  });

  it("normalizes allowed origins including VERCEL_URL and ALLOWED_ORIGINS", () => {
    const origins = getAllowedOrigins({
      NODE_ENV: "production",
      NEXT_PUBLIC_APP_URL: "https://relay.example.com/",
      VERCEL_URL: "relay-git-main.vercel.app",
      ALLOWED_ORIGINS: "https://custom.example.com, https://relay.example.com",
    });

    expect(origins).toEqual([
      "https://relay.example.com",
      "https://relay-git-main.vercel.app",
      "https://custom.example.com",
    ]);
  });
});
