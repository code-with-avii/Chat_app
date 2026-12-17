import { NextResponse, type NextRequest } from "next/server";
import type { CountryCode } from "libphonenumber-js";
import { getSession } from "@/lib/session";
import { logger } from "@/lib/logger";
import { phoneVerificationVerifySchema } from "@/server/schemas/invite.schemas";
import { PhoneError, verifyPhoneNumber } from "@/server/services/phone.service";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const parsed = phoneVerificationVerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid verification payload" },
        { status: 400 }
      );
    }

    const result = await verifyPhoneNumber({
      userId: session.user.id,
      phone: parsed.data.phone,
      code: parsed.data.code,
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
    logger.error({ error: (err as Error).message }, "Phone verification check failed");
    return NextResponse.json(
      { error: "Failed to verify mobile number" },
      { status: 500 }
    );
  }
}
