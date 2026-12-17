# Relay

Relay is a full-stack, real-time 1-on-1 and group messaging application built with Next.js 16 (App Router), React 19, TypeScript, a standalone Socket.IO 4 realtime service, MongoDB & Mongoose 9, Redis, Better Auth, Redux Toolkit, and Cloudinary.

## Architecture (Vercel + Standalone Realtime)

Relay separates stateless web/API delivery from persistent WebSocket state:

- **Web & HTTP API (`src/app/**`)**: Deployed to **Vercel** (Next.js App Router + Node.js Serverless Functions).
- **Standalone Realtime Service (`realtime/server.ts`)**: Deployed as a persistent Docker container (Render, Railway, Fly.io, or EC2) running Socket.IO 4, `@socket.io/redis-adapter`, Redis presence/rate limiting, and graceful `SIGTERM` shutdown.
- **Cross-Service Messaging (`src/server/realtime/publisher.ts`)**: Serverless API routes broadcast `message:new`, `conversation:created`, `conversation:new`, and `conversation:updated` events and join rooms via `@socket.io/redis-emitter` over Redis—zero `globalThis.io` coupling.
- **Cross-Origin Auth (`src/app/api/socket/token/route.ts`)**: Next.js issues short-lived HMAC-SHA256 socket tokens (`POST /api/socket/token`) verified by `realtime/server.ts` during Socket.IO handshakes alongside strict `ALLOWED_ORIGINS` CORS checks.
- **Database**: **MongoDB Atlas** (or MongoDB 7) with serverless connection caching (`src/lib/db.ts`) and dedicated index sync (`npm run db:indexes` / realtime startup).

## Features

- **Real-Time Messaging, Delivery Lifecycle & Read Receipts**: Instant message delivery over Socket.IO (`/api/socket/io`), optimistic UI updates (`sending -> sent -> delivered -> read`), per-user group read tracking (`readBy` and per-member `lastReadMessageIds`), unread counters, and cursor-based history pagination.
- **Reconnect Resync & Idempotent Retries**: On socket reconnect, clients emit `messages:resync` with the last seen message ID per active conversation; failed sends retry using a deterministic `clientMessageId` backed by a unique partial MongoDB index.
- **Message Actions**: Edit sent messages, delete for me (`deletedFor`) or delete for everyone (`deletedForEveryoneAt`), server-verified quoted `replyTo` snapshots, and toggleable emoji reactions (`message:edit`, `message:delete`, `message:react`).
- **Virtualized Message Thread**: Message lists in `ChatThread` and `MessageList` are virtualized with `react-virtuoso`, supporting smooth upward pagination and `followOutput` auto-scrolling.
- **Multi-Tab Presence & Typing Indicators**: Redis-backed `RedisPresenceStore` in production (`MemoryPresenceStore` fallback only in non-production) with `@socket.io/redis-adapter` multi-instance fan-out.
- **Authentication & Onboarding**: Powered by [Better Auth](https://www.better-auth.com/) with MongoDB storage, Redis `secondaryStorage` rate limiting in production, Email/Password, 6-digit Email OTP verification, optional Google & GitHub OAuth, and phone verification + invite auto-acceptance on `/onboarding`.
- **Signed Image Uploads**: Client-side image compression uploaded directly to Cloudinary via `/api/uploads/sign` scoped to `chat_app_uploads/<userId>` and validated server-side.
- **Security & Observability**: Zod environment validation (`src/lib/env.ts`), fail-fast `REDIS_URL` guard in production, dynamic CSP allowing `NEXT_PUBLIC_REALTIME_URL` (`https` + `wss`), `Cache-Control: private, no-store, max-age=0` on authenticated APIs, and redacted `pino` JSON logs.

## Getting Started

### Prerequisites

- **Node.js** `22+` (LTS)
- **MongoDB** (local instance, MongoDB Atlas, or Docker Compose)
- **Redis** (optional in local development; **required** in `NODE_ENV=production`)
- **Cloudinary** account (for avatar and chat image uploads)
- **Resend** API key (required in production for OTP and invite emails)

### 1. Install Dependencies

```bash
npm ci
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env.local` and fill in your credentials:

```bash
cp .env.example .env.local
```

#### Environment Variable Reference

| Variable | Scope | Required in Prod | Description / Default |
| --- | --- | --- | --- |
| `NODE_ENV` | Server / Realtime | Yes | `development`, `test`, or `production` |
| `PORT` | Web Server | No | Next.js HTTP port (default `3000`) |
| `REALTIME_PORT` | Realtime Service | No | Socket.IO server port (default `3001`, falls back to platform `PORT`) |
| `HOSTNAME` | Web / Realtime | No | Bind host (default `0.0.0.0`) |
| `APP_NAME` | Server | No | Application display name in emails (`Relay`) |
| `BETTER_AUTH_URL` | Web Server | Yes | Canonical web app URL (`https://your-app.vercel.app`) |
| `NEXT_PUBLIC_APP_URL` | Client & Server | Yes | Public web origin used in invite links, CORS, and trusted origins |
| `NEXT_PUBLIC_REALTIME_URL` | Client & Next CSP | Yes (split deploy) | Realtime origin (`https://realtime.yourdomain.com`). Empty = same origin |
| `ALLOWED_ORIGINS` | Web & Realtime | Recommended | Comma-separated additional allowed CORS / Better Auth origins |
| `BETTER_AUTH_SECRET` | Web & Realtime | Yes | Session signing secret (`>= 32` chars) |
| `SOCKET_TOKEN_SECRET` | Web & Realtime | Recommended | Dedicated HMAC secret for `/api/socket/token` (`>= 32` chars, defaults to `BETTER_AUTH_SECRET`) |
| `SOCKET_TOKEN_TTL_SECONDS` | Web Server | No | Socket auth token lifetime in seconds (`30`–`3600`, default `120`) |
| `MONGODB_URI` | Web & Realtime | Yes | MongoDB Atlas SRV URI or local MongoDB URI |
| `DB_MAX_POOL_SIZE` | Web & Realtime | No | Mongoose/MongoClient pool cap (default `5` for serverless) |
| `DB_SERVER_SELECTION_TIMEOUT_MS` | Web & Realtime | No | MongoDB server selection timeout ms (default `5000`) |
| `REDIS_URL` | Web & Realtime | **Yes** | Redis URI (`rediss://...` for Upstash/managed Redis); production fails fast if unset |
| `RESEND_API_KEY` | Web Server | Yes | Resend API key for OTP and email invites |
| `EMAIL_FROM` | Web Server | Yes | Sender address (`Relay <no-reply@yourdomain.com>`) |
| `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` | Client & Server | Yes | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | Web Server | Yes | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Web Server | Yes | Cloudinary API secret |
| `CLOUDINARY_UPLOAD_PRESET` | Web Server | No | Signed upload preset (`chat_signed_preset`) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Web Server | No | Optional Google OAuth credentials |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Web Server | No | Optional GitHub OAuth credentials |
| `LOG_LEVEL` | Web & Realtime | No | Pino log level (`info` in prod, `debug` in dev) |

### 3. Sync Database Indexes

```bash
npm run db:indexes
```

### 4. Run Local Development (Web + Realtime)

```bash
npm run dev
```

`npm run dev` starts Next.js on `http://localhost:3000` alongside `realtime/server.ts` on `http://localhost:3001`.

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run Next.js (`dev:web`) and standalone Socket.IO (`dev:realtime`) concurrently |
| `npm run dev:web` | Start only the Next.js development server |
| `npm run dev:realtime` | Start only `realtime/server.ts` with `tsx watch` |
| `npm run build` | Build the Next.js production bundle (Turbopack) |
| `npm run build:webpack` | Build with Webpack (also supports `ANALYZE=true` bundle analyzer) |
| `npm start` | Start Next.js production server (`next start`) |
| `npm run start:realtime` | Start standalone Socket.IO production server (`realtime/server.ts`) |
| `npm run db:indexes` | Synchronize MongoDB collections and indexes |
| `npm run smoke:test` | Run production/staging smoke checks against web + realtime |
| `npm run lint` | Run ESLint across the repository |
| `npm test` | Run the Vitest unit and integration test suite |

## Production Deployment Guide (Vercel + Realtime Docker + Atlas + Redis)

### 1. Provision MongoDB Atlas & Managed Redis

1. **MongoDB Atlas**: Create a cluster in the same region as Vercel (`iad1` / AWS `us-east-1`). Enable network access for Vercel & your realtime host IPs, copy the `mongodb+srv://...` URI, and run `MONGODB_URI="..." npm run db:indexes` from CI or locally once.
2. **Managed Redis** (Upstash, Redis Cloud, or Render Redis): Provision TLS Redis (`rediss://...`) in the same region. Both Vercel and the realtime service MUST point to the same Redis instance.

### 2. Deploy the Standalone Realtime Service (`Dockerfile.realtime`)

Deploy the repository to **Render**, **Railway**, **Fly.io**, or **EC2** using `Dockerfile.realtime`:

- **Dockerfile**: `Dockerfile.realtime`
- **Health check path**: `GET /health`
- **Required env vars**: `NODE_ENV=production`, `MONGODB_URI`, `REDIS_URL`, `BETTER_AUTH_SECRET` (and/or `SOCKET_TOKEN_SECRET` matching Vercel), `NEXT_PUBLIC_APP_URL`, `ALLOWED_ORIGINS`.
- Note the deployed HTTPS URL (e.g. `https://realtime.yourdomain.com`).

### 3. Deploy the Next.js App on Vercel

1. Connect the repository to Vercel (`vercel.json` configures `npm ci`, `npm run build`, region `iad1`, and 30s API function `maxDuration`).
2. Set `NEXT_PUBLIC_REALTIME_URL=https://realtime.yourdomain.com`, `NEXT_PUBLIC_APP_URL`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `SOCKET_TOKEN_SECRET` (must match realtime!), `MONGODB_URI`, `REDIS_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, and Cloudinary vars.
3. Deploy! Preview deployments automatically trust `VERCEL_URL` in Better Auth and realtime CORS when `ALLOWED_ORIGINS` / `VERCEL_URL` are configured.

### Local Full-Stack Docker Compose

```bash
docker compose up --build
```

Starts `mongodb`, `redis`, `web` (port `3000`), and `realtime` (port `3001`).

### Pre-Deploy Checklist

- [ ] `npm run lint`, `npx tsc --noEmit`, `npm test`, and `npm run build` pass locally and in CI.
- [ ] `MONGODB_URI` points to Atlas in the region matching `vercel.json` (`iad1`) and `npm run db:indexes` has succeeded.
- [ ] `REDIS_URL` is configured on **both** Vercel and the realtime service (same Redis instance).
- [ ] `SOCKET_TOKEN_SECRET` (or `BETTER_AUTH_SECRET`) is identical between Vercel and the realtime service (`>= 32` chars).
- [ ] `NEXT_PUBLIC_REALTIME_URL` is set on Vercel at **build time** so `next.config.ts` CSP `connect-src` and the client bundle include your realtime origin.
- [ ] `ALLOWED_ORIGINS` / `NEXT_PUBLIC_APP_URL` on the realtime service includes your exact Vercel domain.
- [ ] `RESEND_API_KEY` and verified `EMAIL_FROM` domain are set on Vercel.
- [ ] Run post-deploy smoke test:

```bash
SMOKE_WEB_URL=https://your-app.vercel.app \
SMOKE_REALTIME_URL=https://realtime.yourdomain.com \
SMOKE_EMAIL=you@example.com \
SMOKE_PASSWORD=your_password \
npm run smoke:test
```
