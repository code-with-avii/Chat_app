import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export interface SocketTokenUser {
  id: string;
  name: string;
  email: string;
  image?: string | null;
  username?: string | null;
}

export interface SocketTokenSession {
  id: string;
  userId: string;
  expiresAt: Date;
}

export interface SocketTokenPayload {
  sub: string;
  name: string;
  email: string;
  image: string | null;
  username: string | null;
  sid: string;
  iat: number;
  exp: number;
  jti: string;
}

const DEFAULT_TTL_SECONDS = 120;

export function getSocketTokenSecret(): string {
  const secret =
    process.env.SOCKET_TOKEN_SECRET?.trim() ||
    process.env.BETTER_AUTH_SECRET?.trim();

  if (!secret || secret.length < 32) {
    throw new Error(
      "SOCKET_TOKEN_SECRET or BETTER_AUTH_SECRET (at least 32 characters) is required for socket token signing"
    );
  }

  return secret;
}

export function getSocketTokenTtlSeconds(): number {
  const raw = process.env.SOCKET_TOKEN_TTL_SECONDS;
  const parsed = raw ? Number(raw) : DEFAULT_TTL_SECONDS;
  if (!Number.isFinite(parsed) || parsed < 30 || parsed > 3600) {
    return DEFAULT_TTL_SECONDS;
  }
  return Math.floor(parsed);
}

function signEncodedPayload(encodedPayload: string, secret: string): string {
  return createHmac("sha256", secret).update(encodedPayload).digest("base64url");
}

export function signSocketToken(
  input: {
    user: SocketTokenUser;
    sessionId: string;
    ttlSeconds?: number;
    nowMs?: number;
  },
  secret = getSocketTokenSecret()
): { token: string; expiresAt: Date } {
  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const ttl = input.ttlSeconds ?? getSocketTokenTtlSeconds();
  const expSec = nowSec + ttl;

  const payload: SocketTokenPayload = {
    sub: input.user.id,
    name: input.user.name,
    email: input.user.email,
    image: input.user.image ?? null,
    username: input.user.username ?? null,
    sid: input.sessionId,
    iat: nowSec,
    exp: expSec,
    jti: randomBytes(8).toString("hex"),
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const signature = signEncodedPayload(encodedPayload, secret);

  return {
    token: `${encodedPayload}.${signature}`,
    expiresAt: new Date(expSec * 1000),
  };
}

export function verifySocketToken(
  token: string,
  options: { secret?: string; nowMs?: number } = {}
): { user: SocketTokenUser; session: SocketTokenSession } {
  if (!token || typeof token !== "string") {
    throw new Error("Unauthorized: Missing socket token");
  }

  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error("Unauthorized: Malformed socket token");
  }

  const [encodedPayload, providedSig] = parts;
  const secret = options.secret ?? getSocketTokenSecret();
  const expectedSig = signEncodedPayload(encodedPayload, secret);

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");

  if (
    providedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(providedBuf, expectedBuf)
  ) {
    throw new Error("Unauthorized: Invalid socket token signature");
  }

  let payload: SocketTokenPayload;
  try {
    const decoded = Buffer.from(encodedPayload, "base64url").toString("utf8");
    payload = JSON.parse(decoded) as SocketTokenPayload;
  } catch {
    throw new Error("Unauthorized: Invalid socket token payload");
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (
    !payload ||
    typeof payload.sub !== "string" ||
    !payload.sub ||
    typeof payload.sid !== "string" ||
    !payload.sid ||
    typeof payload.exp !== "number"
  ) {
    throw new Error("Unauthorized: Incomplete socket token claims");
  }

  if (payload.exp <= nowSec) {
    throw new Error("Unauthorized: Socket token expired");
  }

  return {
    user: {
      id: payload.sub,
      name: payload.name || "User",
      email: payload.email || "",
      image: payload.image ?? null,
      username: payload.username ?? null,
    },
    session: {
      id: payload.sid,
      userId: payload.sub,
      expiresAt: new Date(payload.exp * 1000),
    },
  };
}
