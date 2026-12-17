# Relay

Relay is a full-stack, real-time 1-on-1 and group messaging application built with Next.js, a custom Node.js + Socket.IO server, MongoDB, Better Auth, Redux Toolkit, and Cloudinary.

## Features

- **Real-Time Messaging & Read Receipts**: Instant message delivery over Socket.IO (`/api/socket/io`), optimistic UI updates with acknowledgment confirmation and echo deduplication, cursor-based message history pagination, unread counters, and `message:read` receipts.
- **Multi-Tab Presence & Typing Indicators**: Tracks active socket connections per user (`MemoryPresenceStore`) so contacts see online status on the first connected tab and offline status only after the last tab disconnects, alongside live `typing:start` / `typing:stop` indicators.
- **Authentication & Onboarding**: Powered by [Better Auth](https://www.better-auth.com/) with MongoDB storage, supporting email/password, 6-digit email OTP verification (10-minute expiry), and optional Google and GitHub OAuth. New users complete profile setup at `/onboarding`, which automatically accepts pending email invitations.
- **Contact Discovery & Invites**: Exact-match user lookup by email or verified phone number (`/api/users/lookup`, rate-limited) and shareable/email invite links (`/api/invites`).
- **Signed Image Uploads**: Client-side image resizing/compression (JPEG/PNG/WEBP up to 1920px, preserving animated GIFs, 5 MB max) uploaded directly to Cloudinary using server-signed parameters (`/api/uploads/sign`) scoped to each user's upload folder.
- **Security & Observability**: CSP and frame-ancestors headers configured in `next.config.ts`, per-user Socket.IO token-bucket rate limiting on `message:send`, and structured `pino` logging with automatic redaction of OTPs, passwords, secrets, and message text.

## Tech Stack

- **Framework**: Next.js 16 (App Router), React 19, TypeScript
- **Real-Time Server**: Custom HTTP server (`server.ts`) running Next.js + Socket.IO 4
- **Database**: MongoDB & Mongoose 9
- **Authentication**: Better Auth (Email/Password, Email OTP plugin, Google & GitHub OAuth)
- **State Management**: Redux Toolkit (`conversations`, `messages`, `presence` slices + `socketMiddleware`)
- **UI & Styling**: Tailwind CSS v4, shadcn / Base UI, Lucide icons, Sonner toasts
- **Media & Email**: Cloudinary (signed uploads), Resend (OTP & invite emails)
- **Testing**: Vitest & `mongodb-memory-server`

## Getting Started

### Prerequisites

- **Node.js** (v20+ recommended)
- **MongoDB** (local instance or MongoDB Atlas connection string)
- **Cloudinary** account (for avatar and chat image uploads)
- **Resend** API key (required in production for OTP and invite emails; optional in development)

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env.local` and fill in your credentials:

```bash
cp .env.example .env.local
```

#### Core & Database

| Variable | Description | Example / Default |
| --- | --- | --- |
| `PORT` | HTTP & Socket.IO server port | `3000` |
| `NODE_ENV` | Runtime environment | `development` |
| `APP_NAME` | Application name used in emails | `Relay` |
| `BETTER_AUTH_URL` | Base URL for Better Auth | `http://localhost:3000` |
| `NEXT_PUBLIC_APP_URL` | Public app URL (CORS, invite links, trusted origins) | `http://localhost:3000` |
| `BETTER_AUTH_SECRET` | Session signing secret (minimum 32 characters) | — |
| `MONGODB_URI` | MongoDB connection string | `mongodb://localhost:27017/chat_app` |
| `LOG_LEVEL` | Pino log level (`debug`, `info`, `warn`, `error`) | `info` |

#### Email (Resend)

| Variable | Description |
| --- | --- |
| `RESEND_API_KEY` | Resend API key. When unset in non-production, OTP codes and invite links are printed to the server console. Required in production. |
| `EMAIL_FROM` | Sender address (e.g. `Relay <onboarding@resend.dev>`) |

#### Media Uploads (Cloudinary)

| Variable | Description |
| --- | --- |
| `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret (used by `/api/uploads/sign`) |
| `CLOUDINARY_UPLOAD_PRESET` | Signed upload preset name (defaults to `chat_signed_preset`) |

#### Optional OAuth Providers

Set these if you want Google or GitHub sign-in buttons to authenticate against your OAuth apps:

- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`
- `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`

### 3. Run the Development Server

Start the custom Next.js + Socket.IO server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## Available Scripts

| Command | Script | Description |
| --- | --- | --- |
| `npm run dev` | `tsx watch server.ts` | Start the custom Next.js + Socket.IO development server with hot reload |
| `npm run build` | `next build --webpack` | Build the Next.js production bundle |
| `npm start` | `node start-prod.mjs` | Start the production server (`NODE_ENV=production` via `tsx server.ts`) |
| `npm run lint` | `eslint` | Run ESLint across the repository |
| `npm test` | `vitest run` | Run the Vitest unit and integration test suite |

## Project Structure

```text
├── server.ts                          # Custom Node HTTP + Next.js + Socket.IO server
├── start-prod.mjs                     # Production launcher for server.ts
├── src/
│   ├── proxy.ts                       # Route protection & auth redirects (/chat, /onboarding, /login)
│   ├── app/
│   │   ├── (auth)/                    # Login, register, OTP verify, and onboarding pages
│   │   ├── chat/                      # Authenticated chat workspace and conversation routes
│   │   └── api/
│   │       ├── auth/[...all]/         # Better Auth catch-all handler
│   │       ├── conversations/         # Conversation list/create & paginated messages endpoints
│   │       ├── health/                # MongoDB connectivity health check (GET /api/health)
│   │       ├── invites/               # Email/phone invitation creation
│   │       ├── uploads/sign/          # Signed Cloudinary upload parameters
│   │       ├── user/onboarding/       # Profile completion & pending invite acceptance
│   │       └── users/lookup/          # Exact-match email/phone user lookup
│   ├── features/                      # Feature modules (auth, conversations, messages, presence, landing)
│   ├── lib/                           # Auth, DB, Cloudinary, email, logger, session, and socket helpers
│   ├── server/
│   │   ├── models/                    # Mongoose schemas (User, Conversation, Message, Invite)
│   │   ├── schemas/                   # Zod request validation schemas
│   │   ├── services/                  # Business logic (conversation & message services)
│   │   └── sockets/                   # Socket.IO auth middleware & message/presence/typing handlers
│   ├── store/                         # Redux Toolkit store & Socket.IO middleware
│   └── types/                         # Typed Socket.IO event contracts
└── tests/
    ├── unit/                          # Service, Zod schema, and Redux slice unit tests
    └── integration/                   # Socket.IO + MongoMemoryServer integration tests
```

## Running Tests

Run the Vitest test suite covering services, validation schemas, Redux state, and Socket.IO integration:

```bash
npm test
```

### Test Coverage Highlights

- **Services Unit Tests (`tests/unit/services.test.ts`)**:
  - `createMessage`: Atomically updates parent conversation `lastMessage` snapshot and increments unread counters for recipients.
  - `getMessages`: Cursor pagination ensuring no gaps, no duplicate messages, and strictly chronological ordering.
  - `getOrCreateDirect`: Race-safe concurrent 1-on-1 direct conversation creation guarded by deterministic `directKey`.
  - `markRead`: Atomically resets user unread count to `0` and updates message status to `read`.
- **Zod Schema Tests (`tests/unit/schemas.test.ts`)**:
  - Boundary conditions, valid inputs, and rejection of invalid payloads for socket events (`message:send`, `message:read`, `typing`) and conversation APIs.
- **Socket.IO Integration Tests (`tests/integration/socket.test.ts`)**:
  - In-memory Socket.IO server & `mongodb-memory-server` covering unauthenticated handshake rejection, non-member access prevention, `message:send` acknowledgments and room broadcasts, multi-tab presence tracking, and per-user rate limiting.
- **Redux `messagesSlice` Tests (`tests/unit/messagesSlice.test.ts`)**:
  - Optimistic send (`deliveryStatus: "sending"`), ack confirmation (`deliveryStatus: "sent"`), echo deduplication, send failure handling, and history prepending with cursor metadata.

## Production Deployment

Because Relay runs a custom HTTP + Socket.IO server (`server.ts` / `start-prod.mjs`) with WebSocket support and in-memory presence state, deploy it to a platform that supports persistent Node.js processes (such as a VM, Docker container, Railway, Render, or Fly.io) rather than stateless serverless functions:

```bash
npm run build
npm start
```

You can monitor database readiness via `GET /api/health`.
