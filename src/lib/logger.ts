import pino from "pino";

export const logger = pino({
  level: process.env.LOG_LEVEL || (process.env.NODE_ENV === "production" ? "info" : "debug"),
  redact: {
    paths: [
      "otp",
      "code",
      "password",
      "secret",
      "body.text",
      "text",
      "message.text",
      "payload.text",
      "rawPayload.text",
      "*.text",
      "*.code",
      "*.otp",
      "*.password",
    ],
    remove: true,
  },
  formatters: {
    level: (label) => ({ level: label }),
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});
