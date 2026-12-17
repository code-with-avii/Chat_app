import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { signSocketToken } from "@/server/realtime/socket-token";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
export const maxDuration = 10;

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
};

async function issueSocketTokenResponse() {
  try {
    const session = await getSession();
    if (!session?.user?.id || !session.session?.id) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const user = session.user as {
      id: string;
      name: string;
      email: string;
      image?: string | null;
      username?: string | null;
    };

    const { token, expiresAt } = signSocketToken({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        image: user.image ?? null,
        username: user.username ?? null,
      },
      sessionId: session.session.id,
    });

    return NextResponse.json(
      {
        token,
        expiresAt: expiresAt.toISOString(),
        realtimeUrl: process.env.NEXT_PUBLIC_REALTIME_URL?.trim() || null,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : String(error) },
      "Failed to issue socket authentication token"
    );
    return NextResponse.json(
      { error: "Failed to issue socket token" },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function POST() {
  return issueSocketTokenResponse();
}

export async function GET() {
  return issueSocketTokenResponse();
}
