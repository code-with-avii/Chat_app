import { createRequire } from "node:module";
import { z } from "zod";

// Robust cross-environment loader for @next/env (works in tsx, Node ESM, Vitest, Next.js)
try {
  const require = createRequire(import.meta.url);
  const nextEnv = require("@next/env");
  const loadEnvConfig =
    typeof nextEnv === "function"
      ? nextEnv
      : nextEnv?.loadEnvConfig || nextEnv?.default?.loadEnvConfig;

  if (typeof loadEnvConfig === "function") {
    loadEnvConfig(process.cwd());
  }
} catch {
  // If @next/env cannot be required (e.g. client or bundled edge), fallback gracefully
}

const emptyToUndefined = z
  .string()
  .optional()
  .transform((val) => {
    const trimmed = val?.trim();
    return trimmed ? trimmed : undefined;
  });

const optionalUrl = z
  .string()
  .optional()
  .transform((val) => {
    const trimmed = val?.trim();
    return trimmed ? trimmed : undefined;
  })
  .pipe(z.string().url().optional());

export const clientEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: optionalUrl.transform(
    (val) => val ?? "http://localhost:3000"
  ),
  NEXT_PUBLIC_REALTIME_URL: optionalUrl,
  NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: emptyToUndefined,
});

export type ClientEnv = z.infer<typeof clientEnvSchema>;

/**
 * Reads only NEXT_PUBLIC_* variables using static property access so
 * Next.js/bundler can inline them in browser bundles.
 */
export function getClientEnv(): ClientEnv {
  return clientEnvSchema.parse({
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_REALTIME_URL: process.env.NEXT_PUBLIC_REALTIME_URL,
    NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME:
      process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
  });
}

export const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  REALTIME_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOSTNAME: z.string().trim().min(1).default("0.0.0.0"),
  APP_NAME: z.string().trim().min(1).default("Relay"),

  MONGODB_URI: emptyToUndefined,
  REDIS_URL: emptyToUndefined,

  BETTER_AUTH_SECRET: emptyToUndefined,
  BETTER_AUTH_URL: optionalUrl,
  SOCKET_TOKEN_SECRET: emptyToUndefined,
  SOCKET_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(30)
    .max(3600)
    .default(120),

  NEXT_PUBLIC_APP_URL: optionalUrl.transform(
    (val) => val ?? "http://localhost:3000"
  ),
  NEXT_PUBLIC_REALTIME_URL: optionalUrl,
  ALLOWED_ORIGINS: emptyToUndefined,
  VERCEL_URL: emptyToUndefined,
  VERCEL_PROJECT_PRODUCTION_URL: emptyToUndefined,

  RESEND_API_KEY: emptyToUndefined,
  EMAIL_FROM: emptyToUndefined.transform(
    (val) => val ?? "Relay <onboarding@resend.dev>"
  ),

  NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: emptyToUndefined,
  CLOUDINARY_API_KEY: emptyToUndefined,
  CLOUDINARY_API_SECRET: emptyToUndefined,
  CLOUDINARY_UPLOAD_PRESET: emptyToUndefined.transform(
    (val) => val ?? "chat_signed_preset"
  ),

  GOOGLE_CLIENT_ID: emptyToUndefined,
  GOOGLE_CLIENT_SECRET: emptyToUndefined,
  GITHUB_CLIENT_ID: emptyToUndefined,
  GITHUB_CLIENT_SECRET: emptyToUndefined,

  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),

  DB_MAX_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(5),
  DB_SERVER_SELECTION_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(500)
    .max(30000)
    .default(5000),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function isNextBuildPhase(
  env: Record<string, string | undefined> = process.env
): boolean {
  return env.NEXT_PHASE === "phase-production-build";
}

export interface ValidateServerEnvOptions {
  requireRedisInProduction?: boolean;
  requireDatabase?: boolean;
  requireAuthSecret?: boolean;
}

/**
 * Parses and validates server environment variables.
 * Fails fast in production when required production infrastructure vars are missing
 * (skipped during Next.js static build phase unless explicitly demanded).
 */
export function validateServerEnv(
  rawEnv: Record<string, string | undefined> = process.env,
  options: ValidateServerEnvOptions = {}
): ServerEnv {
  const parsed = serverEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const issuePaths = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${issuePaths}`);
  }

  const env = parsed.data;
  const isProdRuntime =
    env.NODE_ENV === "production" && !isNextBuildPhase(rawEnv);

  const requireDatabase = options.requireDatabase ?? isProdRuntime;
  const requireRedisInProduction =
    options.requireRedisInProduction ?? isProdRuntime;
  const requireAuthSecret = options.requireAuthSecret ?? isProdRuntime;

  const missing: string[] = [];

  if (requireDatabase && !env.MONGODB_URI) {
    missing.push("MONGODB_URI");
  }

  if (requireRedisInProduction && env.NODE_ENV === "production" && !env.REDIS_URL) {
    missing.push("REDIS_URL (required in production for Redis adapter, emitter, presence, and rate limiting)");
  }

  if (requireAuthSecret) {
    if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32) {
      missing.push("BETTER_AUTH_SECRET (must be at least 32 characters)");
    }
  }

  const effectiveSocketSecret = env.SOCKET_TOKEN_SECRET ?? env.BETTER_AUTH_SECRET;
  if (
    requireAuthSecret &&
    (!effectiveSocketSecret || effectiveSocketSecret.length < 32)
  ) {
    missing.push("SOCKET_TOKEN_SECRET or BETTER_AUTH_SECRET (at least 32 characters)");
  }

  if (missing.length > 0) {
    throw new Error(
      `Missing or invalid required environment variables: ${missing.join(", ")}`
    );
  }

  return env;
}

let cachedServerEnv: ServerEnv | null = null;

export function getServerEnv(options?: ValidateServerEnvOptions): ServerEnv {
  if (options) {
    return validateServerEnv(process.env, options);
  }
  if (!cachedServerEnv || process.env.NODE_ENV === "test") {
    cachedServerEnv = validateServerEnv(process.env);
  }
  return cachedServerEnv;
}

function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const withScheme =
      trimmed.startsWith("http://") || trimmed.startsWith("https://")
        ? trimmed
        : `https://${trimmed}`;
    return new URL(withScheme).origin;
  } catch {
    return null;
  }
}

/**
 * Returns normalized allowed origins for CORS and Better Auth trustedOrigins.
 */
export function getAllowedOrigins(
  rawEnv: Record<string, string | undefined> = process.env
): string[] {
  const origins = new Set<string>();

  const candidates = [
    rawEnv.NEXT_PUBLIC_APP_URL,
    rawEnv.BETTER_AUTH_URL,
    rawEnv.VERCEL_URL,
    rawEnv.VERCEL_PROJECT_PRODUCTION_URL,
    ...(rawEnv.ALLOWED_ORIGINS ? rawEnv.ALLOWED_ORIGINS.split(",") : []),
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    const normalized = normalizeOrigin(candidate);
    if (normalized) {
      origins.add(normalized);
    }
  }

  if (rawEnv.NODE_ENV !== "production") {
    origins.add("http://localhost:3000");
    origins.add("http://127.0.0.1:3000");
  }

  return Array.from(origins);
}
