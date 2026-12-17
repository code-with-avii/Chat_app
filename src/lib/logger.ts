import pino from "pino";
import { Writable } from "node:stream";

const isProduction = process.env.NODE_ENV === "production";
const isDevelopment = process.env.NODE_ENV === "development";

function createDevPrettyStream(): Writable {
  return new Writable({
    write(chunk, _encoding, callback) {
      const raw = chunk.toString().trim();
      if (!raw) {
        callback();
        return;
      }
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const { time, level, msg, ...rest } = parsed;
        const levelLabel = String(level ?? "info").toUpperCase();
        const ts = typeof time === "string" ? time : new Date().toISOString();
        const extraKeys = Object.keys(rest);
        const extra = extraKeys.length > 0 ? ` ${JSON.stringify(rest)}` : "";
        process.stdout.write(`[${ts}] ${levelLabel}: ${String(msg ?? "")}${extra}\n`);
      } catch {
        process.stdout.write(`${raw}\n`);
      }
      callback();
    },
  });
}

const baseOptions: pino.LoggerOptions = {
  level: process.env.LOG_LEVEL || (isProduction ? "info" : "debug"),
  redact: {
    paths: [
      "otp",
      "code",
      "password",
      "secret",
      "email",
      "phone",
      "value",
      "token",
      "tokenHash",
      "inviteLink",
      "whatsappUrl",
      "body.text",
      "text",
      "message.text",
      "payload.text",
      "rawPayload.text",
      "*.text",
      "*.code",
      "*.otp",
      "*.password",
      "*.email",
      "*.phone",
      "*.value",
      "*.token",
      "*.tokenHash",
      "*.inviteLink",
      "*.whatsappUrl",
    ],
    remove: true,
  },
  formatters: {
    level: (label) => ({ level: label }),
  },
  timestamp: pino.stdTimeFunctions.isoTime,
};

export const logger = isDevelopment
  ? pino(baseOptions, createDevPrettyStream())
  : pino(baseOptions);
