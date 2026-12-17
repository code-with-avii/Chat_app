import { spawn } from "node:child_process";

const isWindows = process.platform === "win32";
const npxCmd = isWindows ? "npx.cmd" : "npx";

function spawnService(name, args) {
  const child = spawn(npxCmd, args, {
    stdio: "inherit",
    env: process.env,
    shell: isWindows,
  });

  child.on("error", (err) => {
    console.error(`[${name}] Failed to start:`, err.message);
  });

  return child;
}

const web = spawnService("web", ["next", "dev"]);
const realtime = spawnService("realtime", [
  "tsx",
  "--conditions=react-server",
  "watch",
  "realtime/server.ts",
]);

let exiting = false;
function shutdown(signal) {
  if (exiting) return;
  exiting = true;
  if (!web.killed) web.kill(signal);
  if (!realtime.killed) realtime.kill(signal);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

for (const [name, child] of [
  ["web", web],
  ["realtime", realtime],
]) {
  child.on("exit", (code) => {
    if (!exiting) {
      exiting = true;
      console.error(`[${name}] exited with code ${code ?? 0}; stopping other process.`);
      if (!web.killed) web.kill("SIGTERM");
      if (!realtime.killed) realtime.kill("SIGTERM");
      process.exit(code ?? 0);
    }
  });
}
