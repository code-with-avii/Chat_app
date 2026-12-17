import { spawn } from "node:child_process";

process.env.NODE_ENV = "production";

const child = spawn(
  process.execPath,
  ["--import", "tsx", "server.ts"],
  { stdio: "inherit", env: process.env }
);

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
