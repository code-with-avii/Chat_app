import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/session";
import { logger } from "@/lib/logger";
import { acceptInviteBodySchema } from "@/server/schemas/invite.schemas";
import { acceptPendingInvitesForUser } from "@/server/services/invite.service";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const parsed = acceptInviteBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid invite payload" },
        { status: 400 }
      );
    }

    const result = await acceptPendingInvitesForUser({
      userId: session.user.id,
      inviteToken: parsed.data.token,
    });

    return NextResponse.json(
      {
        success: true,
        ...result,
      },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } }
    );
  } catch (err: unknown) {
    logger.error({ error: (err as Error).message }, "Failed to accept pending invites");
    return NextResponse.json(
      { error: "Failed to accept pending invites" },
      { status: 500 }
    );
  }
}
