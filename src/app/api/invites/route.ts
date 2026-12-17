import { NextResponse, type NextRequest } from "next/server";
import type { CountryCode } from "libphonenumber-js";
import { getSession } from "@/lib/session";
import {
  createHttpRateLimiter,
  rateLimitExceededResponse,
} from "@/lib/http-rate-limit";
import { logger } from "@/lib/logger";
import { createInviteBodySchema } from "@/server/schemas/invite.schemas";
import { createInvite, InviteError } from "@/server/services/invite.service";

export const runtime = "nodejs";
export const maxDuration = 30;

// Rate limit: 5 invites/min and 20 invites/day per user (Redis-backed when REDIS_URL is set)
const inviteRateLimiter = createHttpRateLimiter("relay:http:invites", [
  { limit: 5, windowMs: 60_000 },
  { limit: 20, windowMs: 86_400_000 },
]);

export async function POST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const parsed = createInviteBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid request payload",
        },
        { status: 400 }
      );
    }

    const inviterId = session.user.id;
    const rateResult = await inviteRateLimiter.check(inviterId);
    if (!rateResult.allowed) {
      return rateLimitExceededResponse(
        rateResult,
        "Invite rate limit exceeded (maximum 5 per minute and 20 per day)."
      );
    }

    const origin =
      process.env.NEXT_PUBLIC_APP_URL ||
      request.nextUrl.origin ||
      "http://localhost:3000";

    const result = await createInvite({
      inviterId,
      inviterEmail: session.user.email,
      inviterName: session.user.name,
      channel: parsed.data.channel,
      value: parsed.data.value,
      defaultCountry: parsed.data.defaultCountry as CountryCode | undefined,
      origin,
    });

    return NextResponse.json(
      {
        success: true,
        ...result,
      },
      {
        status: 201,
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      }
    );
  } catch (err: unknown) {
    if (err instanceof InviteError) {
      const headers: Record<string, string> = {};
      if (err.extra?.retryAfterSeconds) {
        headers["Retry-After"] = String(err.extra.retryAfterSeconds);
      }
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          ...(err.extra?.alreadyRegistered ? { alreadyRegistered: true } : {}),
        },
        { status: err.status, headers }
      );
    }

    logger.error({ error: (err as Error).message }, "Unexpected error creating invite");
    return NextResponse.json(
      { error: "Failed to create invite" },
      { status: 500 }
    );
  }
}
