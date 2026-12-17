import { io, type Socket } from "socket.io-client";
import type {
  ServerToClientEvents,
  ClientToServerEvents,
} from "@/types/socket-events";

const REALTIME_URL = process.env.NEXT_PUBLIC_REALTIME_URL?.trim() || undefined;

async function fetchSocketAuthToken(): Promise<string | null> {
  if (typeof window === "undefined" || typeof fetch !== "function") {
    return null;
  }

  try {
    const res = await fetch("/api/socket/token", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
    });
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as { token?: string };
    return typeof data.token === "string" && data.token.length > 0
      ? data.token
      : null;
  } catch {
    return null;
  }
}

const socketOptions = {
  autoConnect: false,
  path: "/api/socket/io",
  withCredentials: true,
  transports: ["websocket", "polling"],
  auth: (cb: (data: Record<string, unknown>) => void) => {
    void fetchSocketAuthToken()
      .then((token) => cb(token ? { token } : {}))
      .catch(() => cb({}));
  },
};

export const socket: Socket<ServerToClientEvents, ClientToServerEvents> =
  REALTIME_URL ? io(REALTIME_URL, socketOptions) : io(socketOptions);
