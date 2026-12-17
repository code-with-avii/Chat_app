import "../src/lib/env";
import { randomUUID } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from "../src/types/socket-events";

interface SmokeConfig {
  webUrl: string;
  realtimeUrl: string;
  authCookie?: string;
  email?: string;
  password?: string;
  conversationId?: string;
}

function getConfig(): SmokeConfig {
  const args = process.argv.slice(2);
  const readArg = (flag: string) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const webUrl = (
    readArg("--web-url") ||
    process.env.SMOKE_WEB_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "http://localhost:3000"
  ).replace(/\/+$/, "");

  const realtimeUrl = (
    readArg("--realtime-url") ||
    process.env.SMOKE_REALTIME_URL ||
    process.env.NEXT_PUBLIC_REALTIME_URL ||
    "http://localhost:3001"
  ).replace(/\/+$/, "");

  return {
    webUrl,
    realtimeUrl,
    authCookie: readArg("--cookie") || process.env.SMOKE_AUTH_COOKIE,
    email: process.env.SMOKE_EMAIL,
    password: process.env.SMOKE_PASSWORD,
    conversationId:
      readArg("--conversation-id") || process.env.SMOKE_CONVERSATION_ID,
  };
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Smoke check failed: ${message}`);
  }
}

async function checkHealth(config: SmokeConfig) {
  console.log(`1/4 Checking web health: ${config.webUrl}/api/health`);
  const webRes = await fetch(`${config.webUrl}/api/health`, {
    cache: "no-store",
  });
  const webBody = (await webRes.json()) as {
    status?: string;
    database?: string;
    redis?: string;
  };
  assert(webRes.ok && webBody.status === "ok", `Web health returned ${webRes.status}: ${JSON.stringify(webBody)}`);
  console.log(`   Web healthy (db=${webBody.database}, redis=${webBody.redis})`);

  console.log(`2/4 Checking realtime health: ${config.realtimeUrl}/health`);
  const rtRes = await fetch(`${config.realtimeUrl}/health`, {
    cache: "no-store",
  });
  const rtBody = (await rtRes.json()) as {
    status?: string;
    checks?: { mongodb?: string; redis?: string };
  };
  assert(rtRes.ok && rtBody.status === "ok", `Realtime health returned ${rtRes.status}: ${JSON.stringify(rtBody)}`);
  console.log(
    `   Realtime healthy (mongodb=${rtBody.checks?.mongodb}, redis=${rtBody.checks?.redis})`
  );
}

async function resolveSessionCookie(config: SmokeConfig): Promise<string | null> {
  if (config.authCookie) {
    return config.authCookie;
  }

  if (config.email && config.password) {
    const signInRes = await fetch(`${config.webUrl}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: config.email,
        password: config.password,
      }),
    });
    assert(signInRes.ok, `Smoke sign-in failed with HTTP ${signInRes.status}`);
    const setCookies =
      typeof signInRes.headers.getSetCookie === "function"
        ? signInRes.headers.getSetCookie()
        : [signInRes.headers.get("set-cookie")].filter((v): v is string => !!v);
    const cookieHeader = setCookies
      .map((entry) => entry.split(";")[0])
      .filter(Boolean)
      .join("; ");
    assert(cookieHeader.length > 0, "Sign-in response did not include session cookie");
    return cookieHeader;
  }

  return null;
}

async function checkTokenAndSocket(config: SmokeConfig, cookieHeader: string) {
  console.log(`3/4 Verifying /api/socket/token issuance`);
  const tokenRes = await fetch(`${config.webUrl}/api/socket/token`, {
    method: "POST",
    headers: { Cookie: cookieHeader },
    cache: "no-store",
  });
  assert(tokenRes.ok, `/api/socket/token failed with HTTP ${tokenRes.status}`);
  const tokenData = (await tokenRes.json()) as { token?: string; expiresAt?: string };
  assert(typeof tokenData.token === "string" && tokenData.token.length > 10, "Missing signed socket token");
  console.log(`   Issued signed token expiring at ${tokenData.expiresAt}`);

  console.log(`4/4 Connecting Socket.IO client(s) to ${config.realtimeUrl}`);
  const receiver: Socket<ServerToClientEvents, ClientToServerEvents> = io(
    config.realtimeUrl,
    {
      path: "/api/socket/io",
      transports: ["websocket", "polling"],
      auth: { token: tokenData.token },
    }
  );

  const sender: Socket<ServerToClientEvents, ClientToServerEvents> = io(
    config.realtimeUrl,
    {
      path: "/api/socket/io",
      transports: ["websocket", "polling"],
      auth: { token: tokenData.token },
    }
  );

  try {
    await Promise.all([
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Receiver socket connect timeout")), 10_000);
        receiver.once("connect", () => {
          clearTimeout(timer);
          resolve();
        });
        receiver.once("connect_error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
      }),
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Sender socket connect timeout")), 10_000);
        sender.once("connect", () => {
          clearTimeout(timer);
          resolve();
        });
        sender.once("connect_error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
      }),
    ]);
    console.log("   Both Socket.IO clients connected with signed token");

    let targetConvId = config.conversationId;
    if (!targetConvId) {
      const convRes = await fetch(`${config.webUrl}/api/conversations`, {
        headers: { Cookie: cookieHeader },
        cache: "no-store",
      });
      assert(convRes.ok, `GET /api/conversations failed with HTTP ${convRes.status}`);
      const convs = (await convRes.json()) as Array<{ _id: string }>;
      targetConvId = convs[0]?._id;
    }

    if (!targetConvId) {
      console.log("   No existing conversation found for user; skipping message send+receive probe.");
      return;
    }

    const clientMessageId = `smoke_${randomUUID()}`;
    const text = `Relay smoke ping ${new Date().toISOString()}`;

    const receivedPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Timed out waiting for message:new broadcast on receiver")),
        10_000
      );
      receiver.on("message:new", (msg) => {
        if (msg.clientMessageId === clientMessageId) {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      sender.emit(
        "message:send",
        {
          conversationId: targetConvId!,
          clientMessageId,
          text,
        },
        (ack) => {
          if (!ack?.success) {
            reject(new Error(`message:send rejected: ${ack?.error || "unknown error"}`));
            return;
          }
          resolve();
        }
      );
    });

    await receivedPromise;
    console.log(`   Verified message:send ack + realtime message:new receipt in conv:${targetConvId}`);
  } finally {
    sender.disconnect();
    receiver.disconnect();
  }
}

async function main() {
  const config = getConfig();
  await checkHealth(config);

  const cookieHeader = await resolveSessionCookie(config);
  if (!cookieHeader) {
    console.log(
      "Skipping authenticated /api/socket/token and socket message probe (pass SMOKE_AUTH_COOKIE or SMOKE_EMAIL + SMOKE_PASSWORD to run full flow)."
    );
    return;
  }

  await checkTokenAndSocket(config, cookieHeader);
  console.log("All smoke checks passed.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
