import { afterEach, describe, expect, it, vi } from "vitest";
import { assertRedisConfiguredInProduction } from "../redis";

describe("production Redis fail-fast guard", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("throws in production runtime when REDIS_URL is missing", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("REDIS_URL", "");
    vi.stubEnv("NEXT_PHASE", "");

    expect(() => assertRedisConfiguredInProduction("presence tracking")).toThrow(
      /REDIS_URL is required in production/
    );
  });

  it("does not throw during Next build phase", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("REDIS_URL", "");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");

    expect(() =>
      assertRedisConfiguredInProduction("presence tracking")
    ).not.toThrow();
  });

  it("does not throw in development or test without REDIS_URL", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("REDIS_URL", "");

    expect(() =>
      assertRedisConfiguredInProduction("presence tracking")
    ).not.toThrow();
  });
});
