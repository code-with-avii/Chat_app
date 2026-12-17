import { NextResponse, type NextRequest } from "next/server";
import type { CountryCode } from "libphonenumber-js";
import { getSession } from "@/lib/session";
import { logger } from "@/lib/logger";
import { phoneVerificationRequestSchema } from "@/server/schemas/invite.schemas";
import {
  PhoneError,
  requestPhoneVerification,
} from "@/server/services/phone.service";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user?.id || !session.user.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const parsed = phoneVerificationRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid mobile number" },
        { status: 400 }
      );
    }

    const result = await requestPhoneVerification({
      userId: session.user.id,
      userEmail: session.user.email,
      phone: parsed.data.phone,
      defaultCountry: parsed.data.defaultCountry as CountryCode | undefined,
    });

    return NextResponse.json(
      {
        success: true,
        ...result,
      },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } }
    );
  } catch (err: unknown) {
    if (err instanceof PhoneError) {
      const headers: Record<string, string> = {};
      if (err.retryAfterSeconds) {
        headers["Retry-After"] = String(err.retryAfterSeconds);
      }
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status, headers }
      );
    }
    logger.error({ error: (err as Error).message }, "Phone verification request failed");
    return NextResponse.json(
      { error: "Failed to send phone verification code" },
      { status: 500 }
    );
  }
}
