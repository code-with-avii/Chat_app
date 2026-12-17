import { createRequire } from "node:module";

// Robust cross-environment loader for @next/env (works in tsx, Node ESM, Vitest, Next.js)
try {
  const require = createRequire(import.meta.url);
  const nextEnv = require("@next/env");
  const loadEnvConfig =
    typeof nextEnv === "function"
      ? nextEnv
      : nextEnv?.loadEnvConfig || nextEnv?.default?.loadEnvConfig;

  if (typeof loadEnvConfig === "function") {
    loadEnvConfig(process.cwd());
  }
} catch {
  // If @next/env cannot be required, fallback gracefully
}
