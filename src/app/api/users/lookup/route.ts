import { NextResponse, type NextRequest } from "next/server";
import mongoose from "mongoose";
import type { CountryCode } from "libphonenumber-js";
import { getSession } from "@/lib/session";
import { connectToDatabase } from "@/lib/db";
import {
  createHttpRateLimiter,
  rateLimitExceededResponse,
} from "@/lib/http-rate-limit";
import { logger } from "@/lib/logger";
import { User } from "@/server/models/User";
import { classifyQuery } from "@/lib/classifyQuery";
import { countryCodeSchema } from "@/server/schemas/invite.schemas";

export const runtime = "nodejs";
export const maxDuration = 30;

// Sliding window rate limiter: 20 per minute, 200 per day per user
const lookupRateLimiter = createHttpRateLimiter("relay:http:lookup", [
  { limit: 20, windowMs: 60_000 },
  { limit: 200, windowMs: 86_400_000 },
]);

function buildNotSelfFilter(userId: string): Record<string, unknown> {
  if (mongoose.Types.ObjectId.isValid(userId)) {
    return { _id: { $ne: new mongoose.Types.ObjectId(userId) } };
  }
  return { id: { $ne: userId } };
}

export async function GET(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = request.nextUrl;
    const rawQuery = searchParams.get("q") || "";
    const trimmed = rawQuery.trim();

    if (!trimmed) {
      return NextResponse.json(
        { error: "Query parameter 'q' is required" },
        { status: 400 }
      );
    }

    const countryParam = searchParams.get("country") || undefined;
    const parsedCountry = countryCodeSchema.safeParse(countryParam);
    const defaultCountry: CountryCode = parsedCountry.success && parsedCountry.data
      ? (parsedCountry.data as CountryCode)
      : "US";

    // Rate limiting check
    const rateResult = await lookupRateLimiter.check(session.user.id);
    if (!rateResult.allowed) {
      return rateLimitExceededResponse(
        rateResult,
        "Rate limit exceeded. Please try again later."
      );
    }

    await connectToDatabase();

    const classification = classifyQuery(trimmed, defaultCountry);
    const notSelf = buildNotSelfFilter(session.user.id);

    let userDoc: {
      _id: { toString(): string };
      name: string;
      image?: string | null;
      username?: string | null;
    } | null = null;

    if (classification.type === "email") {
      userDoc = await User.findOne({
        ...notSelf,
        email: classification.value,
        discoverableByEmail: { $ne: false },
      })
        .select("_id name image username")
        .lean()
        .exec();
    } else if (classification.type === "phone") {
      userDoc = await User.findOne({
        ...notSelf,
        phone: classification.value,
        phoneVerified: true,
        discoverableByPhone: { $ne: false },
      })
        .select("_id name image username")
        .lean()
        .exec();
    }

    if (userDoc) {
      // NEVER return email or phone
      return NextResponse.json(
        {
          found: true,
          user: {
            id: userDoc._id.toString(),
            name: userDoc.name,
            image: userDoc.image || null,
            username: userDoc.username || null,
          },
        },
        {
          headers: { "Cache-Control": "private, no-store, max-age=0" },
        }
      );
    }

    if (classification.type === "email" || classification.type === "phone") {
      // Check if user searched their own email/phone or non-discoverable existing user
      const isSelfEmail =
        classification.type === "email" &&
        session.user.email?.toLowerCase() === classification.value;

      const selfPhoneDoc =
        classification.type === "phone"
          ? await User.findOne({
              _id: mongoose.Types.ObjectId.isValid(session.user.id)
                ? new mongoose.Types.ObjectId(session.user.id)
                : session.user.id,
              phone: classification.value,
            })
              .select("_id")
              .lean()
              .exec()
          : null;

      if (isSelfEmail || selfPhoneDoc) {
        return NextResponse.json(
          {
            found: false,
            inviteable: false,
            isSelf: true,
          },
          {
            headers: { "Cache-Control": "private, no-store, max-age=0" },
          }
        );
      }

      return NextResponse.json(
        {
          found: false,
          inviteable: true,
          channel: classification.type,
        },
        {
          headers: { "Cache-Control": "private, no-store, max-age=0" },
        }
      );
    }

    return NextResponse.json(
      {
        found: false,
        inviteable: false,
      },
      {
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      }
    );
  } catch (error: unknown) {
    logger.error(
      { error: (error as Error).message },
      "Failed to process user lookup"
    );
    return NextResponse.json(
      { error: "Failed to look up user" },
      { status: 500 }
    );
  }
}
