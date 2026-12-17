import type { Server, Socket } from "socket.io";
import { connectToDatabase } from "@/lib/db";
import { Conversation } from "@/server/models/Conversation";
import { logger } from "@/lib/logger";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from "@/types/socket-events";

/**
 * PresenceStore abstraction allowing in-memory online tracking
 * with seamless swap capability for @socket.io/redis-adapter / Redis later.
 */
export interface PresenceStore {
  addConnection(
    userId: string,
    socketId: string
  ): Promise<{ isFirst: boolean; onlineCount: number }>;
  removeConnection(
    userId: string,
    socketId: string
  ): Promise<{ isLast: boolean; onlineCount: number }>;
  getOnlineUserIds(): Promise<string[]>;
  isOnline(userId: string): Promise<boolean>;
}

export class MemoryPresenceStore implements PresenceStore {
  // Map of userId -> Set of active socket IDs (supports multi-tab)
  private userSockets = new Map<string, Set<string>>();

  async addConnection(
    userId: string,
    socketId: string
  ): Promise<{ isFirst: boolean; onlineCount: number }> {
    let sockets = this.userSockets.get(userId);
    const isFirst = !sockets || sockets.size === 0;

    if (!sockets) {
      sockets = new Set<string>();
      this.userSockets.set(userId, sockets);
    }

    sockets.add(socketId);
    return { isFirst, onlineCount: sockets.size };
  }

  async removeConnection(
    userId: string,
    socketId: string
  ): Promise<{ isLast: boolean; onlineCount: number }> {
    const sockets = this.userSockets.get(userId);
    if (!sockets) {
      return { isLast: true, onlineCount: 0 };
    }

    sockets.delete(socketId);
    const isLast = sockets.size === 0;

    if (isLast) {
      this.userSockets.delete(userId);
    }

    return { isLast, onlineCount: sockets.size };
  }

  async getOnlineUserIds(): Promise<string[]> {
    return Array.from(this.userSockets.keys());
  }

  async isOnline(userId: string): Promise<boolean> {
    const sockets = this.userSockets.get(userId);
    return !!sockets && sockets.size > 0;
  }
}

// Global presence store instance
export const presenceStore = new MemoryPresenceStore();

/**
 * Retrieves the user IDs of all users who share at least one conversation with the given user.
 */
async function getContactUserIds(userId: string): Promise<string[]> {
  try {
    await connectToDatabase();
    const convs = await Conversation.find({ members: userId })
      .select("members")
      .lean()
      .exec();

    const contactSet = new Set<string>();
    for (const conv of convs) {
      for (const m of conv.members) {
        if (m !== userId) {
          contactSet.add(m);
        }
      }
    }
    return Array.from(contactSet);
  } catch (err) {
    logger.error(
      { userId, error: (err as Error).message },
      "Failed to fetch contact user IDs for presence"
    );
    return [];
  }
}

export function registerPresenceHandlers(
  io: Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
) {
  const userId = socket.data.user.id;

  // On connection: register socket in presence store
  presenceStore.addConnection(userId, socket.id).then(async ({ isFirst }) => {
    // Fetch user's direct contacts
    const contactIds = await getContactUserIds(userId);
    const allOnline = await presenceStore.getOnlineUserIds();
    const onlineSet = new Set(allOnline);

    // Send snapshot ONLY for users who share a conversation with this person
    const onlineContacts = contactIds.filter((id) => onlineSet.has(id));
    socket.emit("presence:snapshot", { onlineUserIds: onlineContacts });

    // Only broadcast to contacts if this is the user's first active tab/connection
    if (isFirst) {
      for (const contactId of contactIds) {
        io.to(`user:${contactId}`).emit("presence:update", {
          userId,
          status: "online",
        });
      }
    }
  });

  // On disconnect: deregister socket
  socket.on("disconnect", async () => {
    const { isLast } = await presenceStore.removeConnection(userId, socket.id);

    // Only broadcast offline to contacts if the user has closed all active tabs/connections
    if (isLast) {
      const contactIds = await getContactUserIds(userId);
      const lastSeen = new Date().toISOString();
      for (const contactId of contactIds) {
        io.to(`user:${contactId}`).emit("presence:update", {
          userId,
          status: "offline",
          lastSeen,
        });
      }
    }
  });
}
