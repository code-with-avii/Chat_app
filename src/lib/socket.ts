import { io, Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from "@/types/socket-events";

// Typed socket.io-client singleton initialized with autoConnect: false (same origin)
export const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({
  autoConnect: false,
  path: "/api/socket/io",
  withCredentials: true,
  transports: ["websocket", "polling"],
});
