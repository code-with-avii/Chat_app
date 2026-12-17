import type { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";
import {
  createHttpRateLimiter,
  getClientIp,
  rateLimitExceededResponse,
} from "@/lib/http-rate-limit";
import { assertRedisConfiguredInProduction } from "@/lib/redis";

export const runtime = "nodejs";
export const maxDuration = 30;

const authHandler = toNextJsHandler(auth);

// HTTP rate limiters for OTP send / resend endpoints (IP + email)
const otpIpRateLimiter = createHttpRateLimiter("relay:http:otp-ip", [
  { limit: 5, windowMs: 60_000 },
  { limit: 20, windowMs: 3_600_000 },
]);

const otpEmailRateLimiter = createHttpRateLimiter("relay:http:otp-email", [
  { limit: 3, windowMs: 60_000 },
  { limit: 10, windowMs: 3_600_000 },
]);

function isOtpSendPath(pathname: string): boolean {
  return (
    pathname.endsWith("/email-otp/send-verification-otp") ||
    pathname.endsWith("/forget-password/email-otp")
  );
}

export async function GET(request: NextRequest) {
  assertRedisConfiguredInProduction("Better Auth");
  return authHandler.GET(request);
}

export async function POST(request: NextRequest) {
  assertRedisConfiguredInProduction("Better Auth");
  if (isOtpSendPath(request.nextUrl.pathname)) {
    const ip = getClientIp(request);
    const ipResult = await otpIpRateLimiter.check(ip);
    if (!ipResult.allowed) {
      return rateLimitExceededResponse(
        ipResult,
        "Too many verification code requests. Please wait before trying again."
      );
    }

    try {
      const cloned = request.clone();
      const body = (await cloned.json().catch(() => null)) as
        | { email?: unknown }
        | null;
      const email =
        typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";

      if (email) {
        const emailResult = await otpEmailRateLimiter.check(email);
        if (!emailResult.allowed) {
          return rateLimitExceededResponse(
            emailResult,
            "Too many verification codes sent to this email. Please wait before resending."
          );
        }
      }
    } catch {
      // Ignore body parse errors and let Better Auth validate the request
    }
  }

  return authHandler.POST(request);
}
