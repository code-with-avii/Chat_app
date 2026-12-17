This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Running Tests

Run the Vitest test suite covering the core, riskiest logic:

```bash
npm test
```

### Test Coverage Highlights

- **Services Unit Tests (`tests/unit/services.test.ts`)**:
  - `createMessage`: Atomically updates parent conversation `lastMessage` snapshot and increments unread counters for recipients.
  - `getMessages`: Cursor pagination (ensuring no gaps, no duplicate messages, and strictly chronological ordering).
  - `getOrCreateDirect`: Race-safe concurrent 1-on-1 direct conversation creation guarded by deterministic `directKey`.
  - `markRead`: Atomically resets user unread count to 0 and updates message status to `read`.
- **Zod Schema Tests (`tests/unit/schemas.test.ts`)**:
  - Tests boundary conditions, valid inputs, and rejection of invalid payloads for socket messages (`message:send`, `message:read`, `typing`) and conversation APIs.
- **Socket.IO Integration Tests (`tests/integration/socket.test.ts`)**:
  - Real in-memory Socket.IO server & `mongodb-memory-server`:
    - Unauthenticated handshake connection rejection.
    - Non-member access and send prevention.
    - `message:send` immediate ack to sender and room broadcast to peers.
    - Multi-tab presence tracking (online on first tab connect, offline on last tab disconnect).
    - Per-socket token bucket rate limit triggers on rapid bursts.
- **Redux messagesSlice Tests (`tests/unit/messagesSlice.test.ts`)**:
  - Optimistic send (`deliveryStatus: "sending"`), ack confirmation (`deliveryStatus: "sent"`), echo deduplication, send failure handling, and history prepending with cursor metadata.

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
