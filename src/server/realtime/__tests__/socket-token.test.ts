import { describe, expect, it } from "vitest";
import { signSocketToken, verifySocketToken } from "../socket-token";

const TEST_SECRET = "test_socket_token_secret_at_least_32_characters_long";

describe("socket-token signing and verification", () => {
  it("signs and verifies a valid user socket token", () => {
    const nowMs = 1_700_000_000_000;
    const { token, expiresAt } = signSocketToken(
      {
        user: {
          id: "user_123",
          name: "Alice",
          email: "alice@example.com",
          image: "https://res.cloudinary.com/demo/image/upload/avatar.png",
          username: "alice",
        },
        sessionId: "sess_abc",
        ttlSeconds: 120,
        nowMs,
      },
      TEST_SECRET
    );

    expect(expiresAt.getTime()).toBe(nowMs + 120_000);

    const verified = verifySocketToken(token, {
      secret: TEST_SECRET,
      nowMs: nowMs + 30_000,
    });

    expect(verified.user).toEqual({
      id: "user_123",
      name: "Alice",
      email: "alice@example.com",
      image: "https://res.cloudinary.com/demo/image/upload/avatar.png",
      username: "alice",
    });
    expect(verified.session.id).toBe("sess_abc");
    expect(verified.session.userId).toBe("user_123");
  });

  it("rejects tampered signatures", () => {
    const { token } = signSocketToken(
      {
        user: { id: "user_1", name: "Alice", email: "a@example.com" },
        sessionId: "sess_1",
      },
      TEST_SECRET
    );
    const [payload, sig] = token.split(".");
    const tamperedSig = `${sig.slice(0, -1)}${sig.endsWith("a") ? "b" : "a"}`;

    expect(() =>
      verifySocketToken(`${payload}.${tamperedSig}`, { secret: TEST_SECRET })
    ).toThrow(/Invalid socket token signature/i);
  });

  it("rejects expired tokens", () => {
    const nowMs = 1_700_000_000_000;
    const { token } = signSocketToken(
      {
        user: { id: "user_1", name: "Alice", email: "a@example.com" },
        sessionId: "sess_1",
        ttlSeconds: 60,
        nowMs,
      },
      TEST_SECRET
    );

    expect(() =>
      verifySocketToken(token, {
        secret: TEST_SECRET,
        nowMs: nowMs + 61_000,
      })
    ).toThrow(/expired/i);
  });

  it("rejects tokens signed with a different secret", () => {
    const { token } = signSocketToken(
      {
        user: { id: "user_1", name: "Alice", email: "a@example.com" },
        sessionId: "sess_1",
      },
      TEST_SECRET
    );

    expect(() =>
      verifySocketToken(token, {
        secret: "another_secret_that_is_also_at_least_32_characters",
      })
    ).toThrow(/Invalid socket token signature/i);
  });
});
