import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import type { Socket } from "socket.io";
import { signSocketToken } from "@/server/realtime/socket-token";

const mockGetSession = vi.fn();

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
    },
  },
}));

import { authSocketMiddleware } from "../middleware/auth";

describe("authSocketMiddleware", () => {
  beforeEach(() => {
    vi.stubEnv(
      "BETTER_AUTH_SECRET",
      "test_auth_secret_at_least_32_characters_for_socket_auth"
    );
    mockGetSession.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("authenticates socket via signed handshake.auth.token without session cookie", async () => {
    const { token } = signSocketToken({
      user: {
        id: "user_token_1",
        name: "Bob",
        email: "bob@example.com",
        image: null,
        username: "bob",
      },
      sessionId: "sess_token_1",
    });

    const socket = {
      handshake: {
        auth: { token },
        headers: {},
      },
      data: {},
    } as unknown as Socket;

    const next = vi.fn();
    await authSocketMiddleware(socket as never, next);

    expect(next).toHaveBeenCalledWith();
    expect(mockGetSession).not.toHaveBeenCalled();
    expect((socket as unknown as { data: { user: { id: string } } }).data.user.id).toBe(
      "user_token_1"
    );
  });

  it("rejects invalid signed handshake.auth.token", async () => {
    const socket = {
      handshake: {
        auth: { token: "invalid.token" },
        headers: {},
      },
      data: {},
    } as unknown as Socket;

    const next = vi.fn();
    await authSocketMiddleware(socket as never, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0]?.[0]).toBeInstanceOf(Error);
  });

  it("falls back to Better Auth cookie session when no token is provided", async () => {
    mockGetSession.mockResolvedValue({
      user: {
        id: "user_cookie_1",
        name: "Carol",
        email: "carol@example.com",
        image: null,
        username: null,
      },
      session: {
        id: "sess_cookie_1",
        userId: "user_cookie_1",
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    const socket = {
      handshake: {
        auth: {},
        headers: { cookie: "better-auth.session_token=abc" },
      },
      data: {},
    } as unknown as Socket;

    const next = vi.fn();
    await authSocketMiddleware(socket as never, next);

    expect(next).toHaveBeenCalledWith();
    expect(mockGetSession).toHaveBeenCalledTimes(1);
    expect((socket as unknown as { data: { user: { id: string } } }).data.user.id).toBe(
      "user_cookie_1"
    );
  });
});
