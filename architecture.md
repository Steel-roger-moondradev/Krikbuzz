# Krikbuzz Live — Architecture

A source-oriented architecture reference for the supplied project snapshot. The design keeps the live match path transactional and short, with AI generation and external event distribution downstream of persisted state.

## System map

```mermaid
flowchart LR
  Fan[Fan browser] -->|HTTPS JSON| Vite[React + Vite client]
  Admin[Admin browser] -->|HTTPS JSON| Vite
  Vite -->|REST /api| Express[Express modular monolith]
  Vite <-->|WebSocket /ws| Hub[WebSocket hub]

  Express --> Auth[Auth module]
  Express --> Match[Match and AI settings modules]
  Express --> Community[Prediction, chat, leaderboard]
  Express --> AdminMod[Admin simulator controls]
  Auth --> DB[(PostgreSQL / Prisma)]
  Match --> DB
  Community --> DB
  AdminMod --> DB

  Sim[Demo cricket simulator] -->|transaction: ball + scoreboard + outbox| DB
  DB -->|outbox publisher| Bus[Redis Pub/Sub when configured]
  Bus --> Hub
  DB -->|sequence replay source| Hub
  DB -->|persisted pending work| CW[Commentary worker]
  DB -->|innings-complete pending work| SW[Summary worker]
  CW -->|Account 2: optional Groq| Groq2[Groq commentary / summary account]
  SW --> Groq2
  Chat[Chat moderation / Ask Match] -->|Account 1: critical Groq| Groq1[Groq moderation / Ask account]
  Community --> Chat
  Chat --> DB
```

The browser is a client of one server application. Modules are separated by responsibility inside the server; they are not separately deployed microservices. The supplied brief targets Vercel for the client and Render for the server, with Neon PostgreSQL and Upstash Redis.

## Runtime components

| Component | Responsibility | State boundary |
| --- | --- | --- |
| React client | Auth, dashboard, match centre, predictions, chat, AI controls, admin console | UI/cache state only; server is authoritative |
| Express API | Validation, auth/roles, route orchestration, consistent errors | Stateless request handling except local fallback limiters |
| Prisma/PostgreSQL | Users, match scoreboard, balls, predictions, chat, AI output/jobs, outbox | Durable source of truth |
| Cricket simulator | Generate and score demo deliveries; resume from persisted state; manage completion/restart | Match row/ball history plus a leased owner |
| Outbox publisher/event bus | Relay committed events to Redis when available | Outbox is durable; Redis Pub/Sub is transient |
| WebSocket hub | Fan out ordered live events and replay from a client sequence | Connection-local buffers; replay reads PostgreSQL |
| AI workers | Claim/retry persisted commentary and innings-summary jobs | Job status, locks, attempts, and output in PostgreSQL |
| Groq Account 1 | Chat moderation and Ask Match | Server-only key; separate model and RPM budget |
| Groq Account 2 | Ball commentary and innings summaries | Server-only key; separate model and RPM budget |

## Live delivery path

```mermaid
sequenceDiagram
  participant S as Simulator
  participant P as PostgreSQL
  participant O as Outbox publisher
  participant R as Redis Pub/Sub
  participant W as WebSocket hub
  participant C as Connected client
  S->>P: Transaction: insert Ball(seq), update Match, insert OutboxEvent
  P-->>S: Commit
  S->>O: Publish/notify committed event
  O->>R: Publish event (when configured)
  R-->>W: Deliver event
  W-->>C: Live ball event
  Note over P,W: Reconnect with since=N reads persisted balls seq > N
```

The commit boundary is the key guarantee: a ball is persisted, scoreboard state updated, and event enqueued together. Only committed state is eligible for broadcast. Redis accelerates distribution between server processes but is not the history store. On reconnect, the client supplies `since=<last sequence>`; the server replays later persisted events in order and then continues with live events. Sequence numbers are unique per match (`@@unique([matchId, seq])`). The ordered event buffer handles events that arrive while replay is in progress.

## Simulator, overs, and restart behavior

The demo match ID is `demo`. Startup recovery loads match state and ball history, including the current innings and batting state. The loop uses a three-second start-to-start cadence and waits three seconds before its first ball. Simulator ownership is coordinated with `simulatorLeaseId` and `simulatorLeaseExpiresAt` in PostgreSQL so multiple server processes do not intentionally run duplicate loops. A process-local started flag also prevents duplicate invocation within one process.

Each delivery is scored by the shared scoring engine:

- `totalRuns = batterRuns + extraRuns`.
- `WIDE` and `NO_BALL` are illegal and do not increment `legalBalls`.
- Other delivery types increment `legalBalls`.
- Current over (one-based) is `floor(previous legalBalls / 6) + 1`.
- Ball position is `(previous legalBalls mod 6) + 1`.
- Display notation after update is `floor(legalBalls / 6).(legalBalls mod 6)`.
- Run rate is `runs / (legalBalls / 6)` (rounded to two places by the Ask Match fact builder); it is not meaningful at zero legal balls.

Thus `2.5` means two completed overs plus five legal balls. Illegal extras can increase runs while leaving the notation unchanged. This same legal-ball count drives over transitions, prediction windows, and innings completion checks.

When the innings or match completes, lifecycle logic advances state or enters the completed state. A completed demo match gets a five-second automatic restart delay. Before reset, the restart path uses a longer lease and checks lease ownership plus whether an admin paused the simulator. The reset transaction clears demo activity and pending match outbox work, resets scoreboard/innings state, and preserves all four AI settings. A process restart during a live match instead recovers from durable state; it does not depend on in-memory delivery history.

## Four AI controls and provider isolation

Four booleans live on `Match`:

```text
aiChatModerationEnabled
aiAskEnabled
aiCommentaryEnabled
aiInningsSummaryEnabled
```

`GET/PATCH /api/matches/demo/ai-settings` exposes the shared demo controls. The admin equivalents are under `/api/admin/demo/ai-settings` and require an admin role. The public write route refuses non-demo match IDs. The UI explains each control, status, provider account, fallback, and quota purpose.

| Setting | Account | Work path | Fallback and isolation |
| --- | --- | --- | --- |
| Chat moderation | 1 | Synchronous moderation decision for a chat submission | Local conservative filter if provider is unavailable/rate-limited while feature remains ON. OFF means no AI moderation by design. |
| Ask Match | 1 | Read verified match/ball facts, classify supported intent, optionally request wording from Groq | Rule-based answer/refusal remains available. The LLM does not establish missing facts. |
| Ball commentary | 2 | Ball commit creates durable pending commentary work; worker later claims and processes it | Deterministic line from the saved ball when switch OFF, key missing, or provider fails. Does not delay score/broadcast. |
| Innings summary | 2 | Innings-complete event creates/reuses a durable job; worker generates three highlights | Three local statistical highlights when switch OFF or provider unavailable. |

Separate credentials, models, and request budgets prevent optional per-delivery commentary from consuming the quota for moderation and questions. With Redis configured, the per-account request limiter is shared; without Redis, each process has its own limiter and aggregate RPM can exceed a single-process setting. Workers store pending/processing/completed/failed state and retry metadata so generation is not tied to an HTTP request. Commentary reads the current switch before making an LLM call, so queued work follows the latest setting. This architecture values predictable quota use and failure isolation while retaining useful non-LLM output.

AI prompts receive only bounded, relevant, verified facts. Commentary is grounded in a specific persisted ball; Ask Match uses database-derived match facts and supported intents; summaries derive from innings ball data. The project does not claim that this guarantees perfect language-model behavior, so deterministic/rule-based fallback is part of the user-facing contract.

## Data model

```mermaid
erDiagram
  User ||--o{ Prediction : submits
  User ||--o{ ChatMessage : writes
  Match ||--o{ Ball : records
  Match ||--o{ Prediction : receives
  Match ||--o{ ChatMessage : hosts
  Match ||--o{ Commentary : has
  Ball ||--o| Commentary : receives
  Match ||--o{ InningsSummary : summarizes

  User { string id PK string email UK enum role }
  Match { string id PK enum status int currentInnings int runs int wickets int legalBalls boolean simulatorPaused boolean aiChatModerationEnabled boolean aiAskEnabled boolean aiCommentaryEnabled boolean aiInningsSummaryEnabled }
  Ball { string id PK string matchId FK int seq int innings int overNumber int totalRuns boolean isLegalDelivery }
  Prediction { string id PK string userId FK string matchId FK int innings int overNumber enum predictedBucket int points }
  ChatMessage { string id PK string userId FK string matchId FK string text string moderationStatus }
  Commentary { string id PK string matchId FK string ballId FK enum status int attempts }
  InningsSummary { string id PK string matchId FK int innings json highlights enum status }
  OutboxEvent { string id PK string aggregateType string aggregateId string eventType json payload enum status int attempts }
```

Important constraints/indexes from the Prisma schema:

- `Ball @@unique([matchId, seq])` enforces per-match sequence uniqueness.
- `Prediction @@unique([userId, matchId, innings, overNumber])` enforces one prediction per user for each over.
- `Commentary.ballId` is unique, allowing at most one commentary record per ball.
- `InningsSummary @@unique([matchId, innings])` prevents duplicate summary records for an innings.
- Match status/start time, simulator lease expiry, ball match/innings/over, job status/availability, and user/match timelines have supporting indexes.
- Foreign keys cascade dependent match/user data where declared.

## API and access boundaries

All API routes mount under `/api`:

| Route | Access | Behavior |
| --- | --- | --- |
| `GET /health` | Public | Health response |
| `POST /auth/signup`, `POST /auth/login` | Public | Auth and token issuance |
| `GET /auth/me` | Authenticated | Current identity |
| `GET /matches`, `GET /matches/:id` | Public | Match list/details |
| `GET /matches/:id/balls?since=N` | Public | Persisted ordered replay slice |
| `GET/PATCH /matches/:id/ai-settings` | Public, demo only | Shared four AI controls; patch validates booleans |
| `POST /matches/:id/predictions` | Authenticated FAN | Prediction submission |
| `GET /matches/:id/leaderboard` | Public | Points ranking |
| `GET/POST /matches/:id/chat` | Read public; post authenticated FAN | Chat history and rate-limited/moderated submission |
| `GET /matches/:id/commentary`, `GET /matches/:id/summary` | Public | AI/deterministic outputs |
| `POST /matches/:id/ask` | Authenticated | Grounded match Q&A |
| `/admin/demo/*` | Authenticated ADMIN | Simulator controls and admin AI settings |
| `/ws?matchId=...&since=N` | WebSocket | Live stream and sequence replay |

## Security and failure boundaries

- Password hashes are server-side; auth routes issue JWTs and middleware enforces role boundaries.
- Zod validation and database uniqueness/transactions protect critical input and concurrency paths.
- Helmet, JSON size limits, and configured CORS origins are applied in Express.
- API keys are read by server configuration and never sent to the client; only configured/not-configured status is exposed.
- Chat moderation provider failure has a local fallback while moderation is enabled. Ask Match has fact-based fallback. Commentary and summaries have deterministic fallbacks.
- Redis loss removes shared Pub/Sub/limiting capabilities; PostgreSQL remains the replay and durable state source. The source includes optional Redis behavior; verify the exact degraded mode in the deployed configuration.
- Durable outbox/job rows and lease expiry support retry/recovery, but provider quota and hosting process availability still affect freshness.

## Deployment shape and operational caveats

The intended layout is a static Vite client on Vercel and one Express service on Render. Neon hosts PostgreSQL; Upstash provides Redis-compatible Pub/Sub/rate limiting. The server must allow the deployed client origin and WebSocket traffic. Apply migrations and seed the demo through the server workspace before public use. Render free services can sleep, so an always-running simulator cannot be promised. Reconnect/replay can recover missed balls after a process or socket interruption once the server is available again.

## Source locations

- Prisma data model: `server/prisma/schema.prisma`
- Scoring rules: `server/src/modules/cricket/scoring.engine.ts`
- Simulator/recovery/restart: `server/src/modules/cricket/simulator.service.ts`
- Match AI setting endpoints: `server/src/modules/matches/ai-settings.controller.ts`
- Event distribution and WebSocket replay: `server/src/modules/realtime/`
- AI provider and fact logic: `server/src/modules/ai/`
- Admin controls UI: `client/src/pages/AdminDashboard.tsx`
