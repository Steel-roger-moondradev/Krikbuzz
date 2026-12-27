# Krikbuzz Live

A real-time cricket match centre with a persisted ball-by-ball simulator, live updates, fan predictions, chat, leaderboard, and opt-in AI features. This repository snapshot is organized as a React/Vite client and an Express/TypeScript server. PostgreSQL is the durable source of truth; the simulator writes each delivery before any realtime publication.

> **Snapshot note:** This documentation describes the source in the supplied `realtime-system (3).zip`. It does not claim that external services, deployment, database connectivity, or tests were run during documentation work. See [Architecture](./architecture.md) for the system map and operational boundaries.

## Product and design decisions

### Four independent AI switches

The Match Centre and Admin Console expose the same four per-match settings. They are stored on the `Match` record and can be changed independently. The public write route is deliberately limited to the `demo` match; simulator lifecycle controls remain admin-only.

| Switch | Provider account | Enabled behavior | Disabled/unavailable behavior |
| --- | --- | --- | --- |
| Chat moderation | Account 1 (critical) | Ask Groq to moderate each submitted message | Chat is intentionally unmoderated by AI when OFF; if provider is unavailable while ON, a conservative local filter checks obvious abuse and personal information |
| Ask Match | Account 1 (critical) | Let Groq phrase answers from verified database facts | Rule-based answers and refusals only; verified facts remain the boundary |
| Ball commentary | Account 2 (optional) | Request a short generated line for each persisted delivery, subject to quota | Deterministic commentary from that ball is still produced |
| Innings summary | Account 2 (optional) | Request three highlights when an innings ends | Three statistical highlights are generated locally |

This is a deliberate quota-isolation decision: high-frequency commentary cannot consume the account reserved for moderation and match questions. Each account has its own model and rolling request budget. Defaults in the project documentation are 8 requests per minute per account; Redis shares the limiter across instances when configured, while the in-process fallback is instance-local. Provider keys belong on the server only. The API reports configured status, never key values.

The controls serve two user needs: demonstrate each AI capability separately and conserve limited provider quota when a feature is not being demonstrated. A queued commentary job re-reads the current setting before asking the provider. Turning an AI feature off does not stop scoring, the simulator, predictions, or WebSocket delivery. AI work is asynchronous and has deterministic or rule-based fallback paths where described above.

### Simulator controls and automatic restart

The demo simulator is paused by default. An authenticated administrator can start/resume, pause, or reset it. The reset operation clears demo balls, predictions, chat, commentary, innings summaries, and pending demo outbox events, then leaves the match at 0/0 and paused. AI settings are preserved.

A completed demo match is automatically restarted after a five-second delay. The restart path uses a database lease and rechecks ownership and the admin pause state before resetting the match. That prevents two server processes from restarting the same match and allows an admin pause to win. Startup recovery rebuilds simulator state from persisted match/ball data, so an ordinary process restart can continue a live match. The lease is the cross-process guard; a process-local flag avoids duplicate loops inside one process.

Deliveries have a three-second start-to-start target cadence, with the first delivery after a three-second wait. If persistence takes longer than the interval, the next delivery waits a full interval instead of generating catch-up bursts.

### Cricket overs and run rate

`legalBalls` counts only legal deliveries. A wide or no-ball adds its total runs but does not increment this counter. A normal delivery, bye, or leg bye increments it. The shared scoring helper calculates the one-based over number before applying the current delivery:

```text
over number = floor(previous legalBalls / 6) + 1
ball in over = (previous legalBalls mod 6) + 1
```

The displayed over notation is derived from the updated legal-ball count:

```text
completed overs = floor(legalBalls / 6)
balls in current over = legalBalls mod 6
overs display = "completed overs.balls in current over"
```

Examples: `0` legal balls → `0.0`; `5` → `0.5`; `6` → `1.0`; `17` → `2.5`. This is cricket notation, not a decimal fraction: `2.5` means two overs and five balls, not 2.5 decimal overs. Run rate is `runs / (legalBalls / 6)`, rounded to two decimal places, and is undefined at zero legal balls. Extras are included in team runs. These rules prevent illegal deliveries from incorrectly advancing the over or denominator.

## Features in this snapshot

- Signup/login with bcrypt password hashing, JWT auth, and `FAN`/`ADMIN` roles.
- Match listing, match detail, and ordered ball-history retrieval.
- Demo simulator with weighted outcomes, persisted scoreboard, restart recovery, and admin lifecycle controls.
- Match-scoped sequence numbers, transactional ball persistence and outbox creation, Redis-backed event distribution when configured, WebSocket delivery, and replay from a requested sequence.
- One prediction per user/match/innings/over, prediction resolution, and leaderboard endpoints.
- Persisted match chat, rate limiting, moderation, and realtime events.
- Asynchronous per-ball commentary and innings-summary workers.
- Grounded Ask Match intent handling and answer fallback behavior.
- Responsive React client with dashboard, match centre, auth pages, and admin console.

## Technology stack

| Area | Technologies found in the supplied source |
| --- | --- |
| Client | React 19, Vite 7, TypeScript, Tailwind CSS 4, React Router 7, TanStack Query, Axios, Zustand, Lucide React |
| Server | Node.js, Express 5, TypeScript, Zod, JWT, bcryptjs, Helmet, Pino HTTP, `ws` |
| Data | PostgreSQL (configured for Neon), Prisma 7 with PostgreSQL adapter |
| Realtime/limits | Redis via ioredis for event distribution and shared provider rate limits when configured |
| AI | Groq API, with separate account keys/models for critical and optional features |
| Hosting targets in supplied project brief | Vercel for client; Render for server; Neon and Upstash |

## Repository layout

```text
realtime-system/
├── client/                 # React application and API clients
├── server/
│   ├── prisma/              # Schema, migrations, seed
│   ├── scripts/             # Admin, reset, verification and load-test utilities
│   └── src/
│       ├── modules/         # auth, matches, cricket, realtime, community, AI, admin
│       ├── middleware/      # auth and error handling
│       ├── config/          # environment and Prisma setup
│       └── server.ts        # HTTP/WebSocket and worker startup
└── vercel.json
```

## Local setup

Use the versions and package lockfiles shipped with the project. Keep environment files private. The supplied archive includes generated/build/dependency material; for routine source sharing, exclude `node_modules`, build output, `.git`, and all `.env` files.

1. Install dependencies in the root and workspaces using the repository's package manager/lockfile.
2. Copy `server/.env.example` to `server/.env` and set the required values listed below.
3. Generate Prisma client and apply migrations using the scripts in the server package.
4. Seed the demo match if the database is empty.
5. Start the server and client in separate terminals using their package scripts.

Typical server scripts found in `server/package.json` include `dev`, `build`, `start`, `typecheck`, `test:unit`, `db:generate`, `db:migrate`, `db:seed`, `reset:demo`, and `admin:promote`. Client scripts include `dev`, `build`, `lint`, and `preview`. Run commands from the repository root with workspace selection appropriate to its root package configuration. The exact scripts may require installed dependencies and configured external services.

To make an account an administrator, use the server's `admin:promote` script with that account's email, then log out and back in so the client receives the updated role claim.

## Environment variables

Names only; never commit values:

- `DATABASE_URL` — PostgreSQL connection string.
- `DIRECT_URL` — direct PostgreSQL URL if required by the Prisma setup.
- `JWT_SECRET` — token signing secret.
- `REDIS_URL` — optional Redis connection for shared event distribution/rate limiting.
- `GROQ_CHAT_ASK_API_KEY` — critical account key for chat moderation and Ask Match.
- `GROQ_CHAT_ASK_MODEL`, `GROQ_CHAT_ASK_RPM` — account 1 model and request budget.
- `GROQ_COMMENTARY_SUMMARY_API_KEY` — optional account key for commentary and summaries.
- `GROQ_COMMENTARY_SUMMARY_MODEL`, `GROQ_COMMENTARY_SUMMARY_RPM` — account 2 model and request budget.
- `FRONTEND_URL` / allowed-client-origin configuration — server CORS allowlist.
- `VITE_API_URL`, `VITE_WS_URL` — client API and WebSocket origins.

Check `server/.env.example` and the environment config for the exact required/default behavior in the project snapshot. Do not put provider secrets in client variables.

## API overview

All paths below are mounted under `/api` unless stated otherwise. Request validation and role checks are enforced by the server.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Health status |
| POST | `/auth/signup` | Create a fan account |
| POST | `/auth/login` | Login and receive token/user |
| GET | `/auth/me` | Current authenticated user |
| GET | `/matches` | List matches |
| GET | `/matches/:id` | Match and scoreboard |
| GET | `/matches/:id/balls?since=0` | Ball history after sequence number |
| GET/PATCH | `/matches/:id/ai-settings` | Public demo-only four AI controls |
| POST | `/matches/:id/predictions` | Fan submits an over prediction |
| GET | `/matches/:id/leaderboard` | Leaderboard |
| GET/POST | `/matches/:id/chat` | Read/post match chat; post is authenticated fan-only |
| GET | `/matches/:id/commentary` | Read generated/deterministic commentary |
| GET | `/matches/:id/summary` | Read innings summaries |
| POST | `/matches/:id/ask` | Authenticated grounded Ask Match request |
| GET | `/admin/demo` | Admin simulator state |
| GET/PATCH | `/admin/demo/ai-settings` | Admin view/update of the same AI settings |
| POST | `/admin/demo/start` | Start/resume demo simulator |
| POST | `/admin/demo/pause` | Pause simulator |
| POST | `/admin/demo/reset` | Clear and pause demo match |

The WebSocket endpoint is `/ws?matchId=<id>&since=<seq>`. Ball messages carry a match ID and increasing sequence number. Clients can reconnect with their latest sequence and receive missed persisted balls before live traffic. Redis is transient distribution; PostgreSQL remains the replay source.

## Testing and verification

The server package includes unit tests for scoring, simulator outcomes/lifecycle/retries, ordered event buffering, and AI intent/provider logic. A WebSocket load-test script is present under `server/scripts`. No test or load-test results are asserted here because they were not executed as part of writing these documents. Use actual command output when recording acceptance status.

## Deployment and limits

The project brief targets Vercel, Render, Neon, and Upstash free tiers. Configure server secrets only in the server host and client public origins in Vercel. Confirm database migrations, Redis Pub/Sub, WebSocket support, CORS, health endpoint, worker startup, and restart behavior against deployed services before calling deployment complete. Free server tiers can sleep and cannot promise an always-on 24/7 simulator; AI quotas, database connection limits, Redis quotas, and WebSocket disconnects also bound behavior. The implementation supports recovery/replay, but that does not remove hosting limits.

## Development prompts and decisions supplied by the project owner

The accompanying prompt file establishes a five-day incremental workflow. The summaries below retain its day-by-day scope and key constraints for future sessions. They are prompt intent, not evidence that each acceptance checklist has been completed.

### Shared prompt context

Build **Krikbuzz Live**, a live cricket centre, with React/Vite/TypeScript/Tailwind/Zustand/TanStack Query/Axios/React Router on the frontend; Node/Express/TypeScript/`ws`/Prisma/JWT/bcrypt/Zod on the backend; Neon PostgreSQL, Upstash Redis, Groq, Vercel, Render; and Vitest/Supertest/WebSocket tests where appropriate. Preserve a modular monolith and separate frontend/backend deployments. PostgreSQL is source of truth; Redis is event distribution and rate limiting, not durable event storage. Persist each ball before broadcast, maintain increasing per-match sequence numbers, keep AI out of the critical live feed, validate critical operations server-side, use transactions/constraints for concurrency, avoid unnecessary or paid infrastructure, protect secrets, and preserve working code/API contracts.

### Day 1 — foundation and authentication

Inspect the supplied project and versions first. Establish/verify the client and server, Prisma/PostgreSQL schema and migrations for users, matches, balls, predictions, chat, commentary, and outbox events; add signup/login, password hashing, JWT, fan/admin authorization, health/match/ball APIs, demo match, and connect the dashboard. Stop at Day 1 scope; do not add simulator, WebSockets, Redis Pub/Sub, predictions, or AI yet. Acceptance is based on real start, database, auth, authorization, demo UI, and existing-test checks.

### Day 2 — simulator, WebSockets, and Redis

Build upon Day 1. Implement cricket scoring and a persistent simulator (demo match, weighted outcomes, legal-ball over progression, scoreboard/run rate, indefinite loop, restart recovery, and duplicate-process prevention), sequence-numbered ball persistence, WebSocket fan-out, reconnect/replay, and Redis Pub/Sub. Keep persistence before publication. Verify latency/replay and simulator behavior with actual tests; do not move ahead until the day's acceptance criteria pass.

### Day 3 — predictions, leaderboard, chat, moderation

Continue from Day 2. Add one prediction per fan per over, correct lock and resolution/scoring, leaderboard, persisted live chat, five messages per ten seconds, AI moderation, and HTTP 422 for rejected content. Protect fan/admin roles and validate server-side. Keep the existing simulator/realtime architecture and demonstrate duplicate rejection, locking, rate limits, and moderation through tests or actual runs.

### Day 4 — AI commentary, Ask Match, summary, selected bonus

Continue from Day 3. Add asynchronous commentary grounded only in persisted ball facts, grounded Ask Match answers/refusals, innings completion summary with three highlights, and a selected bonus if feasible. AI provider failure must not block scoring or live delivery. Record prompt/provider/database/job design, limitations, tests, and incomplete bonuses; stop before deployment.

### Day 5 — integration, deployment, and polish

Audit all modules, fix integration issues, run existing and relevant tests, test WebSockets with 50 clients and report measured results, prepare/deploy Vercel and Render with Neon/Upstash, validate public APIs and secure WebSockets, polish responsive/loading/error/accessibility states, and finish README/deployment walkthrough. Never claim unmeasured scale, passing tests, or successful deployment. Record free-tier limits and actual status.

### Every-day workflow constraints

Each day's work must build on the exact preceding codebase. Inspect before editing, report bugs, make small changes, preserve working implementations/contracts, state changed files and database changes, give exact commands, run requested tests, and stop to fix regressions. At day close, report completed work, files, migrations, actual tests, limitations, environment variable names, and the next starting point. Send the latest ZIP plus status metadata, exclude secrets and generated/dependency folders, and preserve a Git checkpoint/tag for each accepted day.


<details>
<summary>Full supplied five-day prompt packet</summary>

> The text below is preserved as project-owner reference material. Its instructions describe the development workflow; they do not change the scope of this documentation task.

We will follow a five-day, incremental development workflow. You will send me the prompt for the current day along with your latest project ZIP. I will inspect the existing implementation, understand what is already working, and guide you through the next development phase without unnecessarily rewriting working code.

The most important rule: Every day's work must build on the previous day's codebase.
1. Project development workflow
- React + Vite, Express, Neon, Prisma, authentication and match APIs.
- Cricket simulator, ball persistence, sequence numbers, WebSockets, Redis Pub/Sub and replay.
- Predictions, prediction scoring, leaderboard, real-time chat and AI moderation.
- AI commentary, Ask the Match, innings summary and selected bonuses.
- Integration tests, bug fixes, Vercel, Render, production environment and README.
2. Common project context
Use this context with every daily prompt. It ensures that we don't accidentally change the architecture or technologies midway through development.
PROJECT CONTEXT — KRIKBUZZ LIVE
Project objective
Build Krikbuzz Live, a real-time cricket match centre with AI-powered features, fan predictions, leaderboard and live chat.

The project must be developed in five days and deployed using free-tier services.
Fixed technology stack
Frontend
- React
- Vite
- TypeScript
- Tailwind CSS
- Zustand
- TanStack Query
- Axios
- React Router
- Lucide React
Backend
- Node.js
- Express.js
- TypeScript
- ws (WebSocket library)
- Prisma ORM
- JWT authentication
- bcrypt
- Zod validation
Infrastructure
- Neon PostgreSQL: persistent database
- Upstash Redis: Pub/Sub and rate limiting
- Groq API: AI features
- Vercel: frontend hosting
- Render: backend hosting
Testing
- Vitest
- Supertest
- WebSocket integration tests where appropriate
Architectural rules
1. Use a modular monolith for the backend.
2. Deploy the frontend and backend separately.
3. Keep API, simulator, WebSocket hub and lightweight workers as separate modules inside the backend.
4. PostgreSQL is the source of truth.
5. Redis is used for event distribution and rate limiting, not permanent event storage.
6. Every ball must be persisted before it is broadcast.
7. Every ball must have a unique, increasing sequence number per match.
8. AI processing must never block the live match feed.
9. All critical operations must be validated server-side.
10. Use database constraints and transactions for concurrency-sensitive operations.
11. Do not introduce unnecessary infrastructure or microservices.
12. Keep the application compatible with the selected Node.js and dependency versions.
13. Do not introduce paid services or paid dependencies.
14. Never expose API keys or secrets in frontend code or Git.
15. Do not replace existing working implementations without a technical reason.
Required API contracts
GET /api/health
Response: { "status": "ok" }

POST /api/auth/signup
Request: { "email", "password", "name" }
Response: { "token", "user" }

POST /api/auth/login
Request: { "email", "password" }
Response: { "token", "user" }

GET /api/matches

GET /api/matches/:id/balls?since=<seq>

WebSocket:
/ws?matchId=<id>&since=<seq>

Ball event:
{
"type": "ball",
"matchId": "demo",
"seq": 1
}

POST /api/matches/:id/predictions
Request: { "innings", "over", "bucket" }

GET /api/matches/:id/leaderboard

POST /api/matches/:id/chat
Request: { "text" }

POST /api/matches/:id/ask
Request: { "question" }
Response: { "answer" }

POST /api/matches/:id/simulate
Admin-only endpoint.
Mandatory requirements
M1: Authentication and fan/admin role enforcement.

M2: Correct cricket scoring and persistent ball history.

M3: WebSocket delivery under one second under the test conditions, automatic reconnection, and ordered replay of missed balls.

M4: One prediction per fan per over, correct locking and scoring.

M5: Real-time chat, maximum five messages per ten seconds, AI moderation and HTTP 422 for rejected messages.

M6: AI commentary based only on ball data, asynchronous processing, and grounded Ask the Match responses.

M7: Responsive frontend with loading, empty, error and accessibility states.
Important simulator rules
- Demo match ID: demo.
- Generate at least one delivery every three seconds while running.
- Simulator loops indefinitely.
- Use realistic weighted delivery outcomes.
- Legal deliveries determine overs.
- Wides and no-balls do not increment legal-ball count.
- Scoreboard and run rate must be calculated correctly.
- Simulator must resume from persisted match state after restart.
- Prevent duplicate simulator processes.
Development rules
Before modifying anything:
1. Inspect the supplied project ZIP.
2. Read the existing source files and package manifests.
3. Identify completed features and missing features.
4. Inspect the database schema and migrations.
5. Run existing tests if possible.
6. Report existing bugs before introducing changes.
Implementation rules:
- Make the smallest reasonable changes.
- Preserve existing working code.
- Do not regenerate the entire project.
- Do not silently change API contracts.
- Do not invent test results.
- Explain important design decisions.
- Give exact terminal commands.
- Provide complete source files when a file needs replacement.
- Clearly identify files that are new, modified or deleted.
- Run relevant tests after implementation.
- Stop and fix regressions before proceeding.
At the end of each day, provide:
1. Completed functionality.
2. Modified and new files.
3. Database changes.
4. Commands executed.
5. Test results.
6. Known bugs and limitations.
7. Environment variables required (names only, never secret values).
8. Exact next-day starting point.
Do not begin the next day's scope until the current day's acceptance criteria are satisfied.
3. Five daily development prompts
These are the individual prompts you will send when starting each day.
Day 1 — Foundation and authentication
First milestone
DAY 1 — PROJECT FOUNDATION, DATABASE AND AUTHENTICATION
You are helping me develop Krikbuzz Live.

I am providing:
1. The common project context.
2. My latest project ZIP, if an existing project is available.
3. My Day 1 environment and progress metadata.
Your task is to implement Day 1 only.
Objective
Establish the complete project foundation, connect Neon PostgreSQL using Prisma, implement authentication and create the first working match dashboard.
Phase 1: Inspect and plan
- Inspect the project ZIP.
- Identify the frontend and backend setup.
- Check Node.js and npm versions.
- Check package.json files.
- Inspect existing source code.
- Identify existing dependencies.
- Check whether Prisma is configured.
- Check whether Neon connectivity is already implemented.
- Identify existing problems.
Do not recreate working files.
Phase 2: Frontend
Set up or verify:
- React + Vite + TypeScript.
- Tailwind CSS.
- React Router.
- Axios API client.
- Zustand authentication store.
- TanStack Query.
Create:
- Login page.
- Signup page.
- Dashboard.
- Match listing component.
- Basic match centre page.
- Reusable layout and navigation.
Use a professional cricket dashboard design. Make it responsive.
Phase 3: Backend
Set up or verify:
- Express + TypeScript.
- Centralized error handling.
- Environment configuration.
- Zod request validation.
- Prisma database client.
- Authentication middleware.
Phase 4: Database
Configure Neon PostgreSQL.

Design the initial schema for:
- User
- Match
- Ball
- Prediction
- ChatMessage
- Commentary
- OutboxEvent
Include:
- Primary keys.
- Foreign keys.
- Unique constraints.
- Useful indexes.
- Appropriate timestamps.
- Correct data types.
Do not add unnecessary tables.

Use Prisma migrations rather than manually changing the production database schema.
Phase 5: Authentication
Implement:
- Signup.
- Login.
- bcrypt password hashing.
- JWT generation and verification.
- Fan and admin roles.
- Authentication middleware.
- Role-based authorization.
Ensure password hashes are never returned in API responses.
Phase 6: Match APIs
Implement:
- GET /api/health
- GET /api/matches
- GET /api/matches/:id
- GET /api/matches/:id/balls?since=0
Create or seed a demo match with ID demo.

The API must return consistent response structures.
Phase 7: Integration
Connect the React frontend to the backend.

Verify:
- Signup.
- Login.
- Token persistence.
- Protected routes.
- Match listing.
- Demo match retrieval.
- Error handling.
Acceptance criteria
Day 1 is complete only when:
1. Backend starts successfully.
2. Frontend starts successfully.
3. Neon connection works.
4. Prisma migrations work.
5. User signup works.
6. User login works.
7. JWT authentication works.
8. Fan/admin authorization works.
9. Demo match is visible on the frontend.
10. Existing tests pass.
Output requirements
Provide:
- Architecture implemented.
- Database schema explanation.
- API request and response examples.
- Exact commands to run.
- Files created and modified.
- Test results.
- Remaining issues.
Do not implement the simulator, WebSocket, Redis Pub/Sub, predictions or AI functionality yet.

Stop after Day 1 acceptance criteria are met.
Day 2 — Simulator, WebSockets and Redis
DAY 2 — LIVE CRICKET SIMULATOR, WEBSOCKET AND REDIS
I am providing the latest Day 1 project ZIP and the Day 1 completion metadata.

Implement Day 2 on top of the existing codebase.

Do not recreate Day 1 functionality.
Objective
Build an always-live demo cricket match simulator, persistent ball events, WebSocket broadcasting, reconnect recovery and Redis Pub/Sub.
Phase 1: Inspect Day 1
- Inspect the latest ZIP.
- Review the Day 1 completion report.
- Check the database schema.
- Check existing API contracts.
- Run existing tests.
- Verify authentication and match APIs.
- Identify regressions before implementation.
Phase 2: Cricket simulator
Build a modular delivery generator.

Support:
- Dot balls.
- Singles.
- Twos.
- Threes.
- Fours.
- Sixes.
- Wickets.
- Wides.
- No-balls.
- Byes.
- Leg byes.
Use weighted probabilities.

Maintain:
- Total runs.
- Wickets.
- Legal balls.
- Current over.
- Current innings.
- Current batsmen.
- Current bowler.
- Run rate.
The simulator must:
- Run for demo match ID demo.
- Generate at least one delivery every three seconds.
- Loop indefinitely.
- Resume from persisted state.
- Avoid duplicate simulator processes.
Use a database lease or another robust distributed lock mechanism.
Phase 3: Ball persistence
Every ball must have a unique, monotonically increasing sequence number.

Persist:
- Match ID.
- Sequence number.
- Innings.
- Over number.
- Ball number.
- Batter runs.
- Extras.
- Total runs.
- Wicket information.
- Legal delivery flag.
- Timestamp.
Persist the ball and update the match state transactionally.

Implement a transactional outbox so committed events can be published even if the process crashes after the database transaction.
Phase 4: WebSocket implementation
Use the ws library.

Implement:

/ws?matchId=demo&since=100

Requirements:
- Client connects with last received sequence.
- Server validates match and connection.
- Server subscribes to live events before replay and buffers them.
- Server retrieves missed events from PostgreSQL.
- Server sends missed events in ascending sequence order.
- Server flushes buffered live events without duplication.
- Server transitions to live delivery.
- Client deduplicates events by sequence number.
- Client detects sequence gaps and recovers.
Do not use Socket.IO.
Phase 5: Redis Pub/Sub
Use Upstash Redis.

Implement a publisher and subscriber abstraction.

Use match-specific channels, such as:

match:demo

Flow:
1. Persist delivery.
2. Publish committed outbox event.
3. Redis distributes event to subscribed instances.
4. Each WebSocket instance broadcasts to its local clients.
Remember Redis Pub/Sub is not durable. PostgreSQL is responsible for recovery.
Phase 6: Frontend live match
Implement:
- Live scoreboard.
- Current over.
- Ball-by-ball feed.
- Current batsmen and bowler.
- Run rate.
- WebSocket connection indicator.
- Reconnection.
- Replay of missed balls.
- Duplicate event protection.
- Loading and error states.
Phase 7: Tests
Test:
- Legal and illegal delivery scoring.
- Sequence number generation.
- Persistence.
- Simulator restart.
- Duplicate simulator prevention.
- WebSocket connection.
- Replay ordering.
- Replay/live transition race.
- Duplicate event handling.
- Redis publishing and subscription.
- Multiple connected clients.
Acceptance criteria
1. Demo simulator works.
2. Deliveries are persisted.
3. Scoreboard is correct.
4. Sequence numbers are unique and increasing.
5. WebSocket delivers events.
6. Reconnection recovers missed events.
7. Redis Pub/Sub works.
8. Two browser tabs receive the same deliveries.
9. Existing Day 1 functionality remains intact.
Output
Provide architecture, modified files, event JSON contract, test results, commands and known limitations.

Do not implement predictions, chat, AI commentary or Ask the Match yet.

Stop after Day 2 acceptance criteria are met.
Day 3 — Predictions, leaderboard and chat
DAY 3 — PREDICTIONS, LEADERBOARD AND REAL-TIME FAN CHAT
I am providing the latest Day 2 project ZIP and completion metadata.

Implement Day 3 only.

Preserve the existing simulator, WebSocket and authentication functionality.
Objective
Implement interactive predictions, accurate prediction scoring, leaderboard and moderated real-time chat.
Phase 1: Inspect existing implementation
- Inspect project ZIP.
- Review Day 1 and Day 2 metadata.
- Verify simulator and WebSocket.
- Verify existing database schema.
- Run current tests.
- Identify issues before changes.
Phase 2: Predictions
Implement:

POST /api/matches/:id/predictions

Request:
{
"innings": 1,
"over": 18,
"bucket": "6-10"
}

Allowed buckets:
- 0-5
- 6-10
- 11+
Rules:
1. Only authenticated fans can predict.
2. One prediction per user per match, innings and over.
3. Prediction is locked when the over starts.
4. Locked predictions cannot be edited.
5. Validate prediction bucket on the backend.
6. Prevent concurrent duplicate submissions.
Use database unique constraints and transactional logic.
Phase 3: Prediction scoring
After an over completes:
- Calculate total over runs.
- Map actual runs to a prediction bucket.
- Score all eligible predictions.
- Exact prediction: 10 points.
- Adjacent prediction: 3 points.
- Incorrect prediction: 0 points.
Ensure scoring is idempotent.

Repeated processing must never award duplicate points.

Handle incomplete overs and innings changes explicitly.
Phase 4: Leaderboard
Implement:

GET /api/matches/:id/leaderboard

Return:
- User ID.
- Display name.
- Total points.
- Correct predictions.
- Rank.
Use deterministic sorting.

Implement the leaderboard UI.
Phase 5: Real-time fan chat
Implement:

POST /api/matches/:id/chat

Request:
{
"text": "Great shot!"
}

Requirements:
- Authenticated users only.
- Persist accepted messages.
- Broadcast accepted messages using WebSockets.
- Enforce five messages per ten seconds.
- Use Upstash Redis for rate limiting.
- Validate message length.
- Apply AI moderation before accepting messages.
- Return HTTP 422 for rejected messages.
- Return HTTP 429 for rate-limited users.
Define safe behaviour if the AI moderation provider becomes unavailable. Do not silently approve messages when moderation is required.
Phase 6: Frontend
Implement:
- Prediction card.
- Prediction countdown or lock indicator.
- Prediction result.
- Leaderboard.
- Chat panel.
- Live chat messages.
- Chat input validation.
- Rate-limit feedback.
- Moderation rejection feedback.
- Empty and loading states.
Phase 7: Testing
Test:
- Duplicate prediction rejection.
- Concurrent prediction submissions.
- Prediction locking.
- Exact scoring.
- Adjacent scoring.
- Incorrect scoring.
- Idempotent scoring.
- Leaderboard ordering.
- Chat broadcasting.
- Chat persistence.
- Rate limiting.
- Moderation rejection.
- Unauthorized access.
Acceptance criteria
1. Predictions work.
2. Prediction locking is enforced server-side.
3. Scoring is correct.
4. Leaderboard works.
5. Chat is real-time.
6. Chat messages persist.
7. Rate limiting works.
8. AI moderation rejects prohibited messages.
9. Day 1 and Day 2 functionality remains intact.
Output
Provide implementation details, API examples, database changes, test results, modified files and remaining bugs.

Do not implement AI commentary, Ask the Match or bonus features yet.

Stop after Day 3 acceptance criteria are met.
Day 4 — AI and bonus features
DAY 4 — AI COMMENTARY, ASK THE MATCH AND BONUS FEATURES
I am providing the latest Day 3 project ZIP and completion metadata.

Implement Day 4 only.

Preserve all previous working functionality.
Objective
Implement AI-powered commentary, database-grounded cricket Q&A, innings summary and selected bonus features.
Phase 1: Inspect
- Inspect the current project ZIP.
- Review all previous completion metadata.
- Verify existing AI provider configuration.
- Verify ball, player and match data models.
- Run all existing tests.
- Identify missing information before implementation.
Phase 2: AI provider abstraction
Implement a clean AI provider interface.

Required operations:
- Generate commentary.
- Answer match questions.
- Moderate chat messages.
Keep provider-specific logic isolated.

Use Groq if available under the free quota.

Implement:
- Timeouts.
- Error handling.
- Limited retries.
- Request limits.
- Structured responses.
- Graceful degradation.
Never put API secrets in frontend code.
Phase 3: AI commentary
Generate commentary for every persisted delivery.

Requirements:
1. Persist ball.
2. Broadcast ball immediately.
3. Create asynchronous commentary job.
4. Process AI job independently.
5. Generate commentary using only verified ball information.
6. Persist commentary.
7. Broadcast commentary separately.
Do not block ball generation or WebSocket broadcasting.

Use a PostgreSQL-backed AI job table and a lightweight worker loop.

Implement retry handling and prevent duplicate commentary for the same ball.

If the provider fails, the ball feed must continue working.
Phase 4: Ask the Match
Implement:

POST /api/matches/:id/ask

Request:
{
"question": "Who has scored the most runs?"
}

Support intents such as:
- Highest scorer.
- Most wickets.
- Current score.
- Current run rate.
- Last delivery.
- Individual player score.
- Partnership.
- Unknown question.
Workflow:
1. Receive question.
2. Classify intent.
3. Execute predefined parameterized SQL query.
4. Retrieve verified match facts.
5. Provide those facts to the LLM.
6. Generate concise answer.
7. Refuse questions that cannot be answered from stored match data.
Never execute LLM-generated SQL.

Do not invent player statistics or match information.
Phase 5: AI innings summary
When an innings ends:
- Retrieve verified innings statistics.
- Generate exactly three highlights.
- Persist the summary.
- Avoid generating duplicate summaries.
- Display the summary in the frontend.
Phase 6: Bonus features
Prioritize:
1. Simple win-probability heuristic based on verified match state.
2. Wicket push notifications using Web Push and VAPID.
3. PWA installation and offline scorecard.
4. Voice Ask the Match using browser speech APIs.
Implement only what can be completed and tested reliably.

Do not compromise mandatory functionality to add bonuses.
Phase 7: Frontend
Implement:
- AI commentary feed.
- Ask the Match panel.
- Suggested cricket questions.
- AI response loading states.
- Refusal states.
- Innings summary.
- Win probability display.
- Offline indicator if PWA is implemented.
- Voice input if implemented.
Phase 8: Tests
Test:
- Commentary generation.
- Commentary persistence.
- Duplicate commentary prevention.
- AI provider failure.
- AI processing not blocking ball events.
- Ask the Match data grounding.
- Unknown question refusal.
- Incorrect or missing data handling.
- Summary generation.
- Bonus feature behaviour.
Acceptance criteria
1. Ball feed works independently of AI.
2. Commentary is generated asynchronously.
3. Commentary is based on verified ball data.
4. Ask the Match answers supported questions.
5. Unsupported questions are refused.
6. Innings summary contains three highlights.
7. At least one bonus feature works if time allows.
8. Previous functionality remains intact.
Output
Provide the AI architecture, prompts used, database changes, API examples, tests, modified files, provider limitations and unfinished bonuses.

Do not deploy the final application yet.

Stop after Day 4 acceptance criteria are met.
Day 5 — Testing, deployment and final polish
DAY 5 — INTEGRATION TESTING, DEPLOYMENT AND FINAL POLISH
I am providing the latest Day 4 project ZIP and completion metadata.

This is the final development and deployment day.

Do not rewrite working modules or introduce unnecessary new features.
Objective
Verify the complete application, fix integration problems, deploy the frontend and backend, and prepare the final demonstration.
Phase 1: Full project audit
Inspect:
- Frontend.
- Backend.
- Prisma schema.
- Database migrations.
- Simulator.
- WebSocket implementation.
- Redis integration.
- Authentication.
- Predictions.
- Leaderboard.
- Chat.
- AI commentary.
- Ask the Match.
Identify:
- Broken API contracts.
- Missing environment variables.
- Race conditions.
- Unhandled errors.
- Security issues.
- Unfinished functionality.
Phase 2: Integration testing
Run all existing tests.

Add or fix tests for:

Authentication:
- Signup.
- Login.
- Invalid credentials.
- Unauthorized access.
- Admin authorization.
Cricket engine:
- Legal delivery.
- Illegal delivery.
- Extras.
- Wickets.
- Over progression.
- Run rate.
- Persistence.
WebSockets:
- Connection.
- Live fan-out.
- Reconnection.
- Ordered replay.
- Duplicate events.
- Sequence gaps.
Predictions:
- Duplicate rejection.
- Prediction locking.
- Scoring.
- Idempotency.
- Leaderboard.
Chat:
- Persistence.
- Broadcasting.
- Rate limiting.
- AI moderation.
- Error handling.
AI:
- Commentary.
- Provider failure.
- Ask the Match grounding.
- Unknown questions.
- Innings summary.
Phase 3: WebSocket load testing
Create a load-test script with 50 concurrent WebSocket clients.

Measure:
- Successful connections.
- Event delivery latency.
- Sequence gaps.
- Duplicate events.
- Reconnection recovery.
- Backend resource usage if available.
Report actual measured results.

Do not claim 100k concurrent users unless this has actually been tested.
Phase 4: Deployment preparation
Neon
- Configure production PostgreSQL.
- Configure pooled and direct connection URLs as required.
- Apply Prisma migrations.
- Seed the demo match.
Upstash
- Configure production Redis.
- Verify Pub/Sub.
- Verify rate limiting.
Render
Deploy the Express backend as a single Web Service.

Verify:
- Correct start command.
- Environment variables.
- WebSocket support.
- CORS.
- Database connectivity.
- Redis connectivity.
- Health endpoint.
- Simulator startup and restart behaviour.
Vercel
Deploy the React + Vite frontend.

Configure:
- VITE_API_URL.
- VITE_WS_URL.
Verify HTTPS and secure WebSocket connectivity.
Phase 5: Free-tier reliability
Account for:
- Render sleeping and cold starts.
- Neon compute and storage quotas.
- Upstash command limits.
- AI provider quotas.
- WebSocket disconnections.
- Database connection limits.
Do not introduce paid infrastructure.

Clearly document that Render's free service cannot guarantee a continuously running 24/7 simulator.
Phase 6: UI polish
Verify:
- Desktop layout.
- Mobile layout.
- Loading states.
- Empty states.
- Error states.
- Authentication feedback.
- WebSocket status.
- Prediction lock states.
- Chat feedback.
- AI response states.
- Accessibility and keyboard navigation.
Phase 7: Documentation
Update README with:
- Project overview.
- Features.
- Technology stack.
- Architecture diagram.
- Database design.
- API contracts.
- Environment setup.
- Local development instructions.
- Deployment instructions.
- Testing instructions.
- Known limitations.
- AI grounding strategy.
- WebSocket reconnect and replay strategy.
- Scaling discussion.
Include screenshots only if actually available.
Phase 8: Final demonstration preparation
Prepare a walkthrough showing:
1. Signup and login.
2. Live match.
3. Ball-by-ball updates.
4. WebSocket reconnect and replay.
5. Fan predictions.
6. Prediction scoring.
7. Leaderboard.
8. Fan chat.
9. AI moderation.
10. AI commentary.
11. Ask the Match.
Acceptance criteria
1. Frontend is deployed on Vercel.
2. Backend is deployed on Render.
3. Neon database works.
4. Upstash Redis works.
5. All critical APIs work.
6. WebSocket reconnect works.
7. Core tests pass.
8. Application works from the public URL.
9. README is complete.
10. Known limitations are documented.
Final output
Provide:
- Frontend URL.
- Backend URL.
- Deployment status.
- Environment variable names.
- Test summary.
- Actual load-test results.
- Remaining bugs.
- Free-tier limitations.
- Final architecture.
- Demo walkthrough.
Never claim deployment or tests succeeded without verification.
4. Metadata you must send with each day's ZIP
This is extremely important. The ZIP contains the code, but the metadata tells me the exact state of your project and prevents assumptions.

I recommend sending a small PROJECT_STATUS.md file alongside the ZIP.
Metadata template
KRIKBUZZ LIVE — PROJECT STATUS
1. General information
Project: Krikbuzz Live

Current development day: [DAY NUMBER]

Current phase: [PHASE]

Last updated: [DATE]

Project ZIP filename: [FILENAME]

Git branch: [BRANCH]

Latest commit hash: [COMMIT HASH]
2. Environment information
Operating system: [WINDOWS / LINUX / MACOS]

Node.js version: [VERSION]

npm version: [VERSION]

Frontend framework: React + Vite + TypeScript

Backend framework: Express + TypeScript

Package manager: npm
3. Repository structure
Paste the current project directory structure.
4. Environment configuration status
Do not provide actual secrets.
Variable	Configured?	Location
DATABASE_URL	Yes/No	Backend
DIRECT_URL	Yes/No	Backend
JWT_SECRET	Yes/No	Backend
REDIS_URL	Yes/No	Backend
GROQ_API_KEY	Yes/No	Backend
FRONTEND_URL	Yes/No	Backend
VITE_API_URL	Yes/No	Frontend
VITE_WS_URL	Yes/No	Frontend
5. Completed functionality
List features that are implemented and verified.
6. Incomplete functionality
List features that are partially implemented or not started.
7. Database status
Database provider: Neon PostgreSQL

Prisma configured: Yes/No

Latest migration: [MIGRATION NAME]

Tables created: [TABLE NAMES]

Seed data available: Yes/No

Database connection verified: Yes/No
8. API status
Endpoint	Implemented	Tested
GET /api/health		
POST /api/auth/signup		
POST /api/auth/login		
GET /api/matches		
GET /api/matches/:id		
GET /api/matches/:id/balls		
POST /api/matches/:id/predictions		
GET /api/matches/:id/leaderboard		
POST /api/matches/:id/chat		
POST /api/matches/:id/ask		
9. Test results
Command executed:

[COMMAND]

Result:

[PASS / FAIL]

Total tests:

[NUMBER]

Passed:

[NUMBER]

Failed:

[NUMBER]

Warnings:

[NUMBER]

Paste relevant error logs.
10. Current known bugs
1. \
2. \
3. \
11. Deployment status
Vercel: [NOT STARTED / DEPLOYED]

Render: [NOT STARTED / DEPLOYED]

Neon: [NOT STARTED / CONFIGURED]

Upstash: [NOT STARTED / CONFIGURED]

Public frontend URL:

[URL OR NOT AVAILABLE]

Public backend URL:

[URL OR NOT AVAILABLE]
12. Current development blocker
Describe the exact problem, expected behaviour and actual behaviour.
13. Next objective
What should be implemented in the next development session?
14. Additional constraints
Mention anything that must not be changed, including working dependencies, versions, API contracts or existing architecture.
5. Metadata required for each day
You do not need to fill every field manually every day. Use these additional day-specific details.
Day	Additional metadata to provide
Day 1	Node/npm versions, existing project state, Neon status, installed dependencies
Day 2	Database schema, ball model, current match state, simulator status, WebSocket status, Redis status
Day 3	Existing prediction schema, user roles, chat schema, Redis configuration, moderation provider
Day 4	Ball JSON contract, player statistics availability, AI provider/model, existing AI prompts and job architecture
Day 5	All test logs, deployment status, environment variable availability, public URLs, remaining bugs
Important: Never send .env files containing secrets. Send only variable names and whether they are configured.
6. What to include in your project ZIP
At the end of every day, send the latest project ZIP, not just the files you changed.

Recommended ZIP contents

frontend/

backend/

README.md

PROJECT_STATUS.md

package-lock.json files

Prisma schema and migrations

Exclude these
- node_modules/
- .git/
- .env
- .env.local
- API keys and credentials
- Build output folders such as dist/ (unless specifically needed to debug deployment)
7. How we will work together each day
This is the exact process I recommend:
- You send the day's prompt
  Example: Day 1 prompt + project metadata + ZIP.
- I inspect the existing codebase
  I identify the current structure, working features, missing functionality and technical risks.
- We implement one module at a time
  I provide exact file paths, complete code where necessary, commands and explanations.
- You execute and verify
  You run the commands and send actual output or errors. We fix problems before proceeding.
- We close the day
  We verify acceptance criteria, update PROJECT_STATUS.md, and prepare the next day's starting point.
- You send the updated ZIP
  The next day's work starts from this exact codebase.
8. One additional rule: preserve a working checkpoint
At the end of each day, make a Git commit.
git add .
git commit -m "Complete Day 1 - Foundation and Authentication"
git tag day-1-complete
Change the commit message and tag for each subsequent day.

This gives us a recovery point if an implementation introduces a regression.

</details>

