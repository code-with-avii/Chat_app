import type { NextConfig } from "next";
import bundleAnalyzer from "@next/bundle-analyzer";

function buildConnectSrc(): string {
  const sources = new Set<string>([
    "'self'",
    "https://api.cloudinary.com",
    "https://res.cloudinary.com",
    "wss:",
    "ws:",
  ]);

  const realtimeUrl = process.env.NEXT_PUBLIC_REALTIME_URL?.trim();
  if (realtimeUrl) {
    try {
      const parsed = new URL(realtimeUrl);
      sources.add(parsed.origin);
      const wsProtocol = parsed.protocol === "https:" ? "wss:" : "ws:";
      sources.add(`${wsProtocol}//${parsed.host}`);
    } catch {
      // Invalid NEXT_PUBLIC_REALTIME_URL will be caught by src/lib/env.ts validation
    }
  }

  return Array.from(sources).join(" ");
}

const cspHeader = `
  default-src 'self';
  script-src 'self' 'unsafe-eval' 'unsafe-inline';
  style-src 'self' 'unsafe-inline';
  img-src 'self' blob: data: https://res.cloudinary.com;
  font-src 'self' data:;
  connect-src ${buildConnectSrc()};
  frame-ancestors 'none';
  object-src 'none';
  base-uri 'self';
`
  .replace(/\s{2,}/g, " ")
  .trim();

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["mongoose", "mongodb", "pino", "ioredis"],
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
        pathname: "/**",
      },
    ],
  },
  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, max-age=0",
          },
        ],
      },
      {
        source: "/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: cspHeader,
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
        ],
      },
    ];
  },
};

const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
  openAnalyzer: false,
});

export default withBundleAnalyzer(nextConfig);
