import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/session";
import { connectToDatabase } from "@/lib/db";
import { User } from "@/server/models/User";
import { classifyQuery } from "@/lib/classifyQuery";

interface RateLimitRecord {
  minuteTimestamps: number[];
  dayTimestamps: number[];
}

const lookupRateLimits = new Map<string, RateLimitRecord>();

/**
 * In-memory sliding window rate limiter: 20 per minute, 200 per day per user.
 */
function checkRateLimit(userId: string): { allowed: boolean; retryAfter?: number } {
  const now = Date.now();
  let record = lookupRateLimits.get(userId);
  if (!record) {
    record = { minuteTimestamps: [], dayTimestamps: [] };
    lookupRateLimits.set(userId, record);
  }

  record.minuteTimestamps = record.minuteTimestamps.filter((t) => now - t < 60_000);
  record.dayTimestamps = record.dayTimestamps.filter((t) => now - t < 86_400_000);

  if (record.minuteTimestamps.length >= 20) {
    const oldest = record.minuteTimestamps[0];
    return { allowed: false, retryAfter: Math.ceil((60_000 - (now - oldest)) / 1000) };
  }

  if (record.dayTimestamps.length >= 200) {
    const oldest = record.dayTimestamps[0];
    return { allowed: false, retryAfter: Math.ceil((86_400_000 - (now - oldest)) / 1000) };
  }

  record.minuteTimestamps.push(now);
  record.dayTimestamps.push(now);
  return { allowed: true };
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

    // Rate limiting check
    const rateLimit = checkRateLimit(session.user.id);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Rate limit exceeded. Please try again later." },
        {
          status: 429,
          headers: {
            "Retry-After": String(rateLimit.retryAfter || 60),
          },
        }
      );
    }

    await connectToDatabase();

    const classification = classifyQuery(trimmed);

    // Exact match query based on classified input type
    let userDoc: {
      _id: { toString(): string };
      name: string;
      image?: string | null;
      username?: string | null;
    } | null = null;

    if (classification.type === "email") {
      userDoc = await User.findOne({
        _id: { $ne: session.user.id },
        email: classification.value,
        discoverableByEmail: { $ne: false },
      })
        .select("_id name image username")
        .lean()
        .exec();
    } else if (classification.type === "phone") {
      userDoc = await User.findOne({
        _id: { $ne: session.user.id },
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
          headers: { "Cache-Control": "no-store, max-age=0" },
        }
      );
    }

    // Not found
    if (classification.type === "email" || classification.type === "phone") {
      return NextResponse.json(
        {
          found: false,
          inviteable: true,
          channel: classification.type,
        },
        {
          headers: { "Cache-Control": "no-store, max-age=0" },
        }
      );
    }

    return NextResponse.json(
      {
        found: false,
        inviteable: false,
      },
      {
        headers: { "Cache-Control": "no-store, max-age=0" },
      }
    );
  } catch (error: unknown) {
    const err = error as { message?: string };
    return NextResponse.json(
      { error: err.message || "Internal server error" },
      { status: 500 }
    );
  }
}
