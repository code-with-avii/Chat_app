import type { Socket } from "socket.io";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "@/lib/auth";
import { verifySocketToken } from "@/server/realtime/socket-token";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from "@/types/socket-events";

type AuthenticatedSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

export async function authSocketMiddleware(
  socket: AuthenticatedSocket,
  next: (err?: Error) => void
) {
  try {
    const handshakeAuth = socket.handshake.auth as { token?: unknown } | undefined;
    const rawToken =
      typeof handshakeAuth?.token === "string"
        ? handshakeAuth.token.trim()
        : "";

    // 1. Cross-origin signed socket token path (Vercel web -> separate realtime server)
    if (rawToken) {
      const verified = verifySocketToken(rawToken);
      socket.data.user = {
        id: verified.user.id,
        name: verified.user.name,
        email: verified.user.email,
        image: verified.user.image ?? null,
        username: verified.user.username ?? null,
      };
      socket.data.session = verified.session;
      return next();
    }

    // 2. Same-origin Better Auth cookie session fallback (local monolith / tests)
    const rawHeaders = socket.handshake.headers;
    const headers = fromNodeHeaders(rawHeaders);

    const session = await auth.api.getSession({
      headers,
    });

    if (!session?.user) {
      return next(
        new Error("Unauthorized: Invalid or missing socket token or session cookie")
      );
    }

    socket.data.user = {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      image: session.user.image || null,
      username: (session.user as { username?: string | null }).username || null,
    };

    socket.data.session = {
      id: session.session.id,
      userId: session.session.userId,
      expiresAt: new Date(session.session.expiresAt),
    };

    return next();
  } catch (error: unknown) {
    const err = error as { message?: string };
    return next(
      new Error(err.message || "Authentication error in Socket.IO handshake")
    );
  }
}
