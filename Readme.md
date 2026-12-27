# Krikbuzz Live

**A real-time cricket match centre with ordered event streaming, fan predictions, live chat, and independently controlled AI features.**

Krikbuzz Live is a full-stack cricket application built around a persistent, event-driven match engine. It streams ball-by-ball updates to connected clients, supports recovery after WebSocket disconnections, and adds interactive fan features such as over predictions, leaderboards, and chat.

The project focuses not only on visible product features, but also on the engineering decisions required to keep a live feed consistent: durable event persistence, sequence ordering, replay, simulator coordination, asynchronous AI processing, and graceful handling of third-party provider limits.

> **Deployment:** Frontend: [Frontend](https://krikbuzz-ebon.vercel.app/) · Backend/API: [Backend](https://realtime-system.onrender.com)  
> **Status:** Add current deployment and test status before publishing. Do not treat these links or status as verified until populated.

---

## Contents

- [Highlights](#highlights)
- [Technology stack](#technology-stack)
- [System Architecture](https://github.com/Steel-roger-moondradev/Krikbuzz/blob/main/architecture.md)
- [Important engineering decisions](#important-engineering-decisions)
  - [PostgreSQL as the source of truth](#1-postgresql-as-the-source-of-truth)
  - [Persist-before-broadcast event flow](#2-persist-before-broadcast-event-flow)
  - [Ordered WebSocket delivery and replay](#3-ordered-websocket-delivery-and-replay)
  - [Redis PubSub is distribution, not persistence](#4-redis-pubsub-is-distribution-not-persistence)
  - [Asynchronous AI processing](#5-asynchronous-ai-processing)
  - [Four independent public AI controls](#6-four-independent-public-ai-controls)
  - [Automatic demo-match restart and simulator controls](#7-automatic-demo-match-restart-and-simulator-controls)
  - [Prediction target-over and locking rules](#8-prediction-target-over-and-locking-rules)
- [Real-time event lifecycle](#real-time-event-lifecycle)
- [AI feature design](#ai-feature-design)
- [Project structure](#project-structure)
- [API overview](#api-overview)
- [Environment configuration](#environment-configuration)
- [Local development](#local-development)
- [Database and migrations](#database-and-migrations)
- [Testing](#testing)
- [Deployment](#deployment)
- [Known constraints](#known-constraints)
- [Potential improvements](#potential-improvements)

---

## Highlights

### Live match experience
- Live scoreboard and ball-by-ball feed.
- Persistent delivery history and match state.
- Cricket scoring for legal deliveries, wides, no-balls, byes, leg-byes, boundaries, and wickets.
- Current innings, over, score, wickets, and run-rate information.
- Demo-match simulator with pause/resume controls and automatic restart behavior.

### Real-time infrastructure
- WebSocket-based live event delivery using the `ws` library.
- Monotonically increasing per-match event sequence numbers.
- Client-side duplicate protection and sequence-gap detection.
- Replay of missed events after reconnecting.
- Redis Pub/Sub for distributing committed events between backend instances.
- Transactional outbox pattern to reduce the risk of losing an event between database commit and publication.

### Fan engagement
- Authenticated fan predictions for an upcoming over.
- Prediction locking when the target over begins.
- Prediction scoring and leaderboard.
- Real-time chat.
- Chat rate limiting and configurable AI moderation.

### AI features
- Ball-based AI commentary.
- Ask the Match, grounded in stored match facts.
- AI-generated innings summaries.
- Four independently controlled AI capabilities, allowing the application to avoid unnecessary Groq requests when a feature is disabled.
- Failure handling and deterministic fallbacks where implemented.

---

## Technology stack

| Area | Technologies |
|---|---|
| Frontend | React, Vite, TypeScript, Tailwind CSS |
| Client state and data | Zustand, TanStack Query, Axios |
| Routing and UI | React Router, Lucide React |
| Backend | Node.js, Express.js, TypeScript |
| Real-time transport | `ws` WebSocket library |
| Database | Neon PostgreSQL |
| ORM and migrations | Prisma |
| Distributed messaging and rate limiting | Upstash Redis |
| Authentication | JWT, bcrypt |
| Validation | Zod |
| AI provider | Groq API |
| Frontend hosting | Vercel |
| Backend hosting | Render |
| Testing | Vitest, Supertest, and project-specific WebSocket tests |

---

## System Architecture

The detailed system architecture, component interactions, and design diagrams are documented separately:

**[View the Krikbuzz Live Architecture](https://github.com/Steel-roger-moondradev/Krikbuzz/blob/main/architecture.md)**

---

## Important engineering decisions

This section documents the reasoning behind several non-trivial implementation choices. These decisions matter because a live score feed has different correctness requirements from a conventional request/response application.

### 1. PostgreSQL as the source of truth

**Decision:** Persist match state and ball history in PostgreSQL. Use Redis for distribution and rate limiting, not as the permanent event store.

**Why:** Redis Pub/Sub is not a durable event log. A subscriber that is disconnected or unavailable can miss a published message. Treating Redis as the only record of a delivery would make recovery unreliable.

**Resulting design:**
- A delivery is committed to PostgreSQL before it is broadcast.
- The ball history can be queried using a sequence cursor.
- A reconnecting client can recover missed events from the database.
- Redis can be restarted or a subscriber can reconnect without making Redis the authority for match history.

### 2. Persist-before-broadcast event flow

**Decision:** Do not broadcast a ball before its database transaction commits.

**Why:** If a client receives a delivery that later fails to persist, the live UI can display a state that the backend cannot reproduce after a reconnect. Persisting first makes the database record the durable basis for the event.

**Resulting design:**
1. Generate a delivery.
2. Update match state and persist the ball in a transaction.
3. Assign the next per-match sequence number.
4. Record an outbox event as part of the transaction.
5. Publish the committed event asynchronously.

This separates durable state changes from best-effort event distribution.

### 3. Ordered WebSocket delivery and replay

**Problem addressed:** WebSocket connections can disconnect, reconnect, receive duplicate messages, or observe events out of order. A client that simply appends every received message can end up with an inconsistent scorecard.

**Decision:** Give each persisted ball a monotonically increasing sequence number within its match and make the client track the last sequence it has processed.

**Recovery behavior:**
- The client reconnects with its last successfully processed sequence.
- The server replays persisted events after that sequence in ascending order.
- Live events arriving during replay are buffered so the replay-to-live transition does not silently skip them.
- The client rejects duplicate or already-processed sequence numbers.
- If the client detects a gap, it requests recovery instead of assuming that the missing event will arrive later.

The database-backed replay path is important: Redis Pub/Sub distributes current events, while PostgreSQL provides the history needed for recovery.

### 4. Redis Pub/Sub is distribution, not persistence

**Decision:** Use match-specific Redis channels to distribute committed events to WebSocket server instances, while retaining PostgreSQL as the durable source.

**Why:** Pub/Sub is useful for low-latency fan-out but does not provide durable delivery to offline subscribers. Combining Pub/Sub with database replay avoids relying on a transient message channel for correctness.

**Trade-off:** The system must handle publication retries, duplicate delivery, and subscriber reconnects. Consumers therefore need idempotent or sequence-aware processing.

### 5. Asynchronous AI processing

**Problem addressed:** A slow, rate-limited, or unavailable AI provider must not delay a cricket delivery or block the live scoreboard.

**Decision:** Keep AI work outside the critical simulator and live-event path.

**Design intent:**
- Persist and broadcast the ball independently.
- Enqueue or record AI work for background processing.
- Let a worker request commentary or summaries only when the corresponding feature is enabled.
- Persist generated output and distribute it separately from the ball event.
- Handle provider errors and quota limits without stopping the match feed.

This isolates the latency and availability characteristics of the external AI provider from the core match engine.

### 6. Four independent public AI controls

Krikbuzz Live exposes four separate AI feature controls. They are public feature settings rather than admin-only simulator controls.

| AI control | What it controls | Reason for separating it |
|---|---|---|
| Chat moderation | Groq-based moderation of incoming chat messages | Moderation can be enabled independently of generated match content |
| Ask the Match | AI-generated answers to supported match questions | Question answering can consume quota independently of commentary |
| Ball commentary | AI commentary generated from persisted delivery data | Commentary can be disabled without affecting live ball delivery |
| Innings summary | AI-generated innings highlights/summary | Summary generation is a separate workload and can be enabled only when wanted |

**Why four controls instead of one global AI switch?**

A single switch would couple unrelated workloads. For example, an operator or user might want AI commentary while keeping AI chat moderation disabled, or want Ask the Match without generating commentary for every delivery. Separate controls make that choice explicit and allow each feature's request volume to be managed independently.

**Quota and reliability rationale:**
- Groq usage is limited by provider quotas and rate limits.
- Disabling a feature prevents new requests for that feature.
- Turning off commentary avoids repeated model calls for every new delivery.
- Turning off Ask the Match prevents new question-answering calls.
- Turning off innings summary prevents new summary-generation calls.
- Turning off chat moderation disables the AI moderation request path.
- The core match feed remains available even when AI features are disabled or the provider is unavailable.

The AI settings are stored at match level in PostgreSQL and default to **OFF**, so the application does not unexpectedly consume the AI quota on startup. The settings are publicly controllable as feature toggles; admin-only simulator controls remain separate.

> **Important distinction:** Turning a feature OFF prevents new requests for that feature. It does not imply that already-generated commentary or summaries are deleted.

### 7. Automatic demo-match restart and simulator controls

**Problem addressed:** The demo match is intended to provide a continuously usable demonstration. Once a finite match reaches its completed state, leaving it completed makes the live experience appear inactive and requires someone to manually reset it before the next demonstration.

**Decision:** Add automatic restart behavior for the demo match, while retaining explicit simulator pause/resume controls.

**Design considerations:**
- A completed match must be reset to a valid initial live state before new deliveries are generated.
- Resetting must not leave stale ball, commentary, chat, or prediction records attached to the next demo run.
- Simulator ownership must remain coordinated so that a process restart or multiple backend instances do not start competing simulator loops.
- The simulator must respect its persisted pause state.
- Restart behavior must coexist with the simulator lease mechanism rather than bypassing it.

The implementation includes persisted simulator administration state, including a `simulatorPaused` flag and simulator lease tracking. The automatic restart path is intended to restore the demo match to a fresh live state and allow the simulator to continue, while manual pause/resume remains available for controlled demonstrations and maintenance.

**Why this matters:** A simple in-memory `setInterval` reset is not sufficient for a deployed backend. The process can restart, the hosting platform can sleep, or more than one instance can attempt to run the simulator. Persisted control state and lease-based ownership make simulator behavior more predictable across process lifecycles.

**Operational limitation:** Automatic restart does not remove hosting-platform constraints. On a free Render service, sleeping and cold starts can interrupt continuous simulation. The simulator can resume when the backend starts again, but a free service cannot guarantee an uninterrupted 24/7 match.

### 8. Prediction target-over and locking rules

**Problem addressed:** Prediction APIs can return conflicts if the frontend and backend calculate the target over differently, particularly around over transitions.

**Decision:** Predictions target the **upcoming over**. Fans can submit or update a prediction throughout the current over, and the prediction locks once the first delivery of the target over has started.

**Correctness requirements:**
- Frontend and backend use the same target-over calculation.
- The server is authoritative for the lock decision.
- A prediction is unique per user, match, innings, and target over.
- Database constraints and transactional checks protect against concurrent duplicate submissions.
- Scoring is idempotent so that reprocessing a completed over cannot award points twice.

This avoids a timing mismatch where the UI presents a prediction as open while the backend already considers the target over started.

---

## Real-time event lifecycle

For the detailed event flow, sequencing model, WebSocket replay behavior, and architecture diagrams, see the [Architecture documentation](https://github.com/Steel-roger-moondradev/Krikbuzz/blob/main/architecture.md).

---

## AI feature design

### Ball commentary
Commentary is based on persisted delivery information rather than unverified model assumptions. It is processed asynchronously so that an AI request cannot hold up the delivery simulator or ball broadcast.

### Ask the Match
The intended grounding strategy is to retrieve verified match facts through predefined, parameterized queries and then use those facts to formulate an answer. The model should not be allowed to invent match statistics or execute model-generated SQL. Unsupported questions should be handled explicitly rather than answered with fabricated information.

### Innings summary
The summary worker uses innings data and produces a concise set of highlights. Summary work is independent of the live ball feed and should avoid duplicate processing for the same innings.

### Provider failure and quota handling
Groq can return rate-limit errors or invalid structured output. Those failures should be handled at the AI feature boundary:
- Do not stop or roll back a persisted delivery because AI failed.
- Apply bounded retries where appropriate.
- Use deterministic fallback behavior for supported outputs where implemented.
- Avoid repeated requests when a feature is disabled.
- Keep provider credentials on the backend only.

---

## Project structure

The repository is organized as an npm workspace monorepo. The following is a high-level view; exact filenames can vary as the implementation evolves.

```text
krikbuzz-live/
├── client/
│   ├── src/
│   │   ├── api/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── stores/
│   │   └── ...
│   └── package.json
├── server/
│   ├── prisma/
│   │   ├── schema.prisma
│   │   └── migrations/
│   ├── scripts/
│   ├── src/
│   │   ├── modules/
│   │   │   ├── auth/
│   │   │   ├── matches/
│   │   │   ├── realtime/
│   │   │   ├── predictions/
│   │   │   ├── chat/
│   │   │   └── ...
│   │   ├── workers/
│   │   └── server.ts
│   └── package.json
├── package.json
├── package-lock.json
├── render.yaml
├── vercel.json
└── README.md
```

---

## API overview

The following routes are part of the project's documented API surface. Confirm exact response envelopes and authentication requirements against the current route handlers before relying on these examples as an integration contract.

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Backend health check |
| `POST` | `/api/auth/signup` | Create an account |
| `POST` | `/api/auth/login` | Authenticate a user |
| `GET` | `/api/matches` | List available matches |
| `GET` | `/api/matches/:id` | Retrieve match details, if implemented |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Retrieve ball events after a sequence cursor |
| `POST` | `/api/matches/:id/predictions` | Submit a prediction |
| `GET` | `/api/matches/:id/leaderboard` | Retrieve the match leaderboard |
| `POST` | `/api/matches/:id/chat` | Submit a chat message |
| `POST` | `/api/matches/:id/ask` | Ask a match-related question |
| `GET` / `PATCH` | Match AI settings route | Read or update the four AI controls; confirm exact method and path in route definitions |
| Admin route(s) | Simulator controls | Pause/resume or administer the demo simulator; confirm exact paths in route definitions |

### WebSocket

The documented connection pattern is:

```text
/ws?matchId=<match-id>&since=<last-processed-sequence>
```

The `since` cursor allows the server to identify events that the client may have missed. Verify the exact event types and payload fields against the current WebSocket server before building an external client.

---

## Environment configuration

Create local environment files from the repository's `.env.example` files. Never commit real credentials.

The following names are known project configuration items; confirm required/optional status and exact names in the current environment schema before deployment.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string, typically the pooled application connection |
| `DIRECT_URL` | Direct PostgreSQL connection used by Prisma operations that require it |
| `JWT_SECRET` | Signs and verifies authentication tokens |
| `REDIS_URL` | Upstash Redis connection |
| `GROQ_API_KEY` | Backend-only Groq API credential |
| `FRONTEND_URL` | Allowed frontend origin / CORS configuration |
| `VITE_API_URL` | Frontend API base URL |
| `VITE_WS_URL` | Frontend WebSocket base URL |

Example placeholders:

```dotenv
DATABASE_URL="postgresql://<user>:<password>@<host>/<database>?sslmode=require"
DIRECT_URL="postgresql://<user>:<password>@<host>/<database>?sslmode=require"
JWT_SECRET="<replace-with-a-long-random-secret>"
REDIS_URL="rediss://<user>:<password>@<host>:<port>"
GROQ_API_KEY="<server-side-groq-api-key>"
FRONTEND_URL="http://localhost:5173"
```

Frontend variables should use the `VITE_` prefix and must never contain server secrets.

---

## Local development

### Prerequisites

- Node.js version compatible with the repository's `engines` field and installed dependencies.
- npm.
- Neon PostgreSQL or a compatible PostgreSQL instance.
- Upstash Redis or a compatible Redis instance.
- A Groq API key if you want to exercise enabled AI features.

### Install dependencies

From the repository root:

```bash
npm ci
```

If the repository is not using a root npm workspace lockfile in your checkout, follow the package-lock arrangement present in the repository and install from the relevant workspace instead.

### Configure environment

Create the backend and frontend environment files using the example files. Add valid database and Redis connection strings. Keep `.env` files out of Git.

### Generate Prisma Client and apply migrations

Run the Prisma commands from the backend workspace, using the repository's configured Prisma schema/configuration:

```bash
cd server
npx prisma generate --config prisma.config.ts
npx prisma migrate deploy --config prisma.config.ts
```

For a local development migration, use the repository's configured migration workflow and an appropriate migration name. Do not use production migration commands to create schema changes.

If the project exposes a seed script, run the exact script declared in `server/package.json`, for example:

```bash
npm run db:seed
```

The seed command above is illustrative: check the actual scripts before running it.

### Start the application

From the repository root, inspect the root `package.json` scripts. If separate workspace commands are provided, start the server and client in separate terminals.

Typical workspace commands may look like:

```bash
npm run dev --workspace=server
npm run dev --workspace=client
```

Use these only if the corresponding scripts exist in the checked-out manifests.

### Build

```bash
npm run build --workspace=server
npm run build --workspace=client
```

Run the exact scripts declared by the workspaces. The server build may invoke Prisma Client generation as a prebuild step.

---

## Database and migrations

PostgreSQL is the durable store for match state and application data. Prisma manages the schema and migration history.

Important data domains include:
- Users and roles.
- Matches and persisted deliveries.
- Predictions and scoring information.
- Chat messages.
- AI settings and generated AI content.
- Simulator coordination state.
- Outbox events and background-worker state.

Use migrations to evolve the schema. Do not manually edit production tables in a way that bypasses the migration history.

The simulator's persisted pause state and lease identifier are particularly important: they help coordinate simulator lifecycle across backend restarts and avoid relying solely on process-local memory.

---

## Testing

The project uses Vitest and Supertest, with additional tests for WebSocket and worker behavior where present.

Important scenarios to test include:

| Area | Scenarios |
|---|---|
| Authentication | Signup, login, invalid credentials, protected routes, role enforcement |
| Cricket scoring | Legal/illegal deliveries, extras, wickets, over progression, score and run rate |
| Persistence | Transactional ball writes, sequence uniqueness, match state consistency |
| Simulator | Restart/resume behavior, pause state, lease ownership, duplicate-process prevention |
| WebSockets | Live delivery, ordering, replay, reconnect, gap recovery, duplicate handling |
| Predictions | Upcoming-over calculation, lock boundary, duplicate submissions, scoring idempotency |
| Chat | Persistence, broadcast, rate limits, moderation enabled/disabled behavior |
| AI | Four independent settings, no request when disabled, provider errors, fallbacks, grounded answers |

Run the test scripts declared in the relevant package manifests. Add actual test totals and command output here only after running the tests in the current checkout.

---

## Deployment

The planned deployment topology separates the frontend and backend:

| Service | Platform | Responsibility |
|---|---|---|
| Frontend | Vercel | React + Vite application |
| Backend | Render | Express API, simulator, WebSocket server, and workers |
| Database | Neon | PostgreSQL persistence |
| Redis | Upstash | Pub/Sub and rate limiting |
| AI provider | Groq | AI features when enabled |

### Deployment checklist

1. Provision the Neon database and configure pooled and direct connection strings as required.
2. Provision Upstash Redis and configure the backend connection.
3. Configure backend environment variables on Render.
4. Apply Prisma migrations to the production database.
5. Deploy the backend and verify the health endpoint.
6. Configure the frontend API and WebSocket URLs.
7. Deploy the frontend to Vercel.
8. Verify CORS, HTTPS, secure WebSocket connectivity, authentication, and the live match feed.
9. Verify simulator pause/resume and restart behavior in the deployed environment.
10. Test each AI toggle independently and confirm disabled features do not issue new Groq requests.

### Free-tier considerations

Free-tier hosting is useful for a portfolio demonstration but does not guarantee always-on operation. In particular:
- A sleeping backend can interrupt the live simulator and WebSocket connections.
- Cold starts can delay the next connection or simulator activity.
- Database, Redis, and AI providers impose usage limits.
- AI rate limits can delay or prevent generated content.
- WebSocket clients must be prepared to reconnect and recover missed events.

The application should be described as a demonstration deployment unless its production availability and load characteristics have been independently measured.

---

## Known constraints

- Groq requests are subject to provider quotas, rate limits, and model availability.
- Disabling an AI feature prevents new requests for that feature; it does not erase previously stored AI output.
- Redis Pub/Sub is not a durable event store. Recovery depends on persisted database history.
- Free Render services may sleep and cannot guarantee uninterrupted 24/7 simulation.
- A demo simulator is not equivalent to an official live sports data feed.
- Performance and concurrency claims should be published only when supported by repeatable load-test results.

---

## Potential improvements

Potential future work, subject to project scope:
- Add production observability dashboards and structured tracing across simulator, outbox, Redis, and WebSocket delivery.
- Add operational metrics for event lag, replay volume, sequence gaps, worker retries, and AI provider failures.
- Add stronger end-to-end tests for replay/live transition races and multi-instance simulator ownership.
- Add configurable retention and archival policies for old demo events and generated AI content.
- Add a real cricket data provider behind a provider abstraction.
- Add deployment health checks and operational alerts for stalled workers.

---

## Author

**Dev Moondra**

- GitHub: [Dev moondra](https://github.com/Steel-roger-moondradev)
- LinkedIn: [Dev moondra](https://www.linkedin.com/in/dev002/)

---

## Documentation note

This README is a project-level technical description. Before publishing, replace the URL and profile placeholders, verify route paths and response payloads against the current source, and add only test results and screenshots that have actually been produced by the current repository.
