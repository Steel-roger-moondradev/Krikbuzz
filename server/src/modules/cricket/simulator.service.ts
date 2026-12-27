
import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'

import { prisma } from '../../config/prisma.js'
import { applyDelivery } from './scoring.engine.js'
import {
  advanceBattingState,
  generateDelivery,
} from './simulator.engine.js'
import {
  getDeliveryLifecycle,
  MAX_LEGAL_BALLS,
} from './match-lifecycle.js'
import { getSimulatorRetryDelay } from './simulator-retry.js'
import { publishMatchEvent } from '../realtime/event-bus.js'

import type { BattingState } from './simulator.engine.js'
import type { DeliveryInput } from './scoring.types.js'

const MATCH_ID = 'demo'
const TICK_INTERVAL_MS = 3_000
const LEASE_DURATION_MS = 10_000
const RETRY_BASE_DELAY_MS = 1_000
const RETRY_MAX_DELAY_MS = 10_000
const LEASE_BUSY_RETRY_MS = 3_000
const AUTO_RESTART_DELAY_MS = 5_000
const AUTO_RESTART_LEASE_MS = 60_000

const TRANSACTION_OPTIONS = {
  // The simulator and prediction service both update/lock the Match row.
  // Use the same isolation level so normal concurrent updates wait instead
  // of producing SERIALIZABLE (40001) conflicts.
  isolationLevel: 'ReadCommitted' as const,
  maxWait: 15_000,
  timeout: 30_000,
}

const INDIA_LINEUP = [
  'Rohit Sharma', 'Shubman Gill', 'Virat Kohli', 'Shreyas Iyer',
  'KL Rahul', 'Hardik Pandya', 'Ravindra Jadeja', 'Axar Patel',
  'Kuldeep Yadav', 'Jasprit Bumrah', 'Mohammed Siraj',
]

const AUSTRALIA_LINEUP = [
  'Travis Head', 'David Warner', 'Steve Smith', 'Marnus Labuschagne',
  'Glenn Maxwell', 'Mitchell Marsh', 'Alex Carey', 'Pat Cummins',
  'Mitchell Starc', 'Josh Hazlewood', 'Adam Zampa',
]

let simulatorStarted = false

interface SimulatorState {
  batting: BattingState
  innings: number
  battingTeam: string
  runs: number
  wickets: number
  legalBalls: number
  target: number | null
  nextSeq: number
}

type PersistResult =
  | 'PERSISTED'
  | 'INNINGS_CHANGED'
  | 'MATCH_COMPLETED'
  | 'LEASE_LOST'

type LeaseResult = 'ACQUIRED' | 'BUSY' | 'NOT_LIVE'
type SessionResult = 'RETRY' | 'MATCH_COMPLETED' | 'NOT_LIVE' | 'STOPPED'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function lineupForInnings(innings: number): string[] {
  if (innings === 1) return INDIA_LINEUP
  if (innings === 2) return AUSTRALIA_LINEUP
  throw new Error(`Unsupported innings: ${innings}`)
}

function initialBattingState(innings: number): BattingState {
  const battingLineup = lineupForInnings(innings)
  return {
    striker: battingLineup[0]!,
    nonStriker: battingLineup[1]!,
    nextBatterIndex: 2,
    battingLineup,
  }
}

async function acquireLease(ownerId: string): Promise<LeaseResult> {
  const match = await prisma.match.findUnique({
    where: { id: MATCH_ID },
    select: { status: true, simulatorPaused: true },
  })

  if (!match || match.status !== 'LIVE' || match.simulatorPaused) return 'NOT_LIVE'

  const now = new Date()
  const result = await prisma.match.updateMany({
    where: {
      id: MATCH_ID,
      status: 'LIVE',
      simulatorPaused: false,
      OR: [
        { simulatorLeaseId: ownerId },
        { simulatorLeaseId: null },
        { simulatorLeaseExpiresAt: { lt: now } },
      ],
    },
    data: {
      simulatorLeaseId: ownerId,
      simulatorLeaseExpiresAt: new Date(now.getTime() + LEASE_DURATION_MS),
    },
  })

  return result.count === 1 ? 'ACQUIRED' : 'BUSY'
}

async function releaseLease(ownerId: string): Promise<void> {
  await prisma.match.updateMany({
    where: { id: MATCH_ID, simulatorLeaseId: ownerId },
    data: { simulatorLeaseId: null, simulatorLeaseExpiresAt: null },
  })
}

/**
 * Restart a completed demo match without changing its identity or AI settings.
 * The match-row lease makes the reset single-owner across server instances.
 * A paused match is deliberately never restarted automatically.
 */
async function autoRestartCompletedMatch(
  ownerId: string,
  isStopped: () => boolean,
): Promise<boolean> {
  const now = new Date()

  // Claim only an unpaused completed match. An existing, unexpired lease owned
  // by another process must be allowed to finish before this process retries.
  const claim = await prisma.match.updateMany({
    where: {
      id: MATCH_ID,
      status: 'COMPLETED',
      simulatorPaused: false,
      OR: [
        { simulatorLeaseId: ownerId },
        { simulatorLeaseId: null },
        { simulatorLeaseExpiresAt: { lt: now } },
      ],
    },
    data: {
      simulatorLeaseId: ownerId,
      simulatorLeaseExpiresAt: new Date(now.getTime() + AUTO_RESTART_LEASE_MS),
    },
  })

  if (claim.count !== 1) return false

  console.info(
    `[Simulator] Match completed. Automatic restart in ${AUTO_RESTART_DELAY_MS}ms.`,
  )
  await sleep(AUTO_RESTART_DELAY_MS)

  // Respect shutdown requests and an administrator pausing the simulator
  // during the five-second presentation window.
  if (isStopped()) return false

  const restarted = await prisma.$transaction(
    async (tx) => {
      // This conditional update both locks the Match row and verifies that
      // this process still owns the restart and that an admin has not paused.
      const ownership = await tx.match.updateMany({
        where: {
          id: MATCH_ID,
          status: 'COMPLETED',
          simulatorPaused: false,
          simulatorLeaseId: ownerId,
        },
        data: {
          simulatorLeaseExpiresAt: new Date(
            Date.now() + AUTO_RESTART_LEASE_MS,
          ),
        },
      })

      if (ownership.count !== 1) return false

      // Preserve the established reset-demo cleanup order and scope.
      await tx.commentary.deleteMany({ where: { matchId: MATCH_ID } })
      await tx.chatMessage.deleteMany({ where: { matchId: MATCH_ID } })
      await tx.prediction.deleteMany({ where: { matchId: MATCH_ID } })
      await tx.inningsSummary.deleteMany({ where: { matchId: MATCH_ID } })
      await tx.ball.deleteMany({ where: { matchId: MATCH_ID } })
      await tx.outboxEvent.deleteMany({
        where: { aggregateType: 'Match', aggregateId: MATCH_ID },
      })

      await tx.match.update({
        where: { id: MATCH_ID },
        data: {
          status: 'LIVE',
          simulatorPaused: false,
          currentInnings: 1,
          runs: 0,
          wickets: 0,
          legalBalls: 0,
          target: null,
          simulatorLeaseId: null,
          simulatorLeaseExpiresAt: null,
          // Intentionally preserve aiEnabled and all per-feature AI switches.
        },
      })

      return true
    },
    TRANSACTION_OPTIONS,
  )

  if (restarted) {
    console.info('[Simulator] Demo match automatically restarted: 0/0, innings 1.')

    // Notify every WebSocket instance so connected clients clear their old
    // sequence cursor and replay the new match from ball 1. A Redis outage must
    // not roll back or block the already-committed database reset.
    try {
      await publishMatchEvent({ type: 'reset', matchId: MATCH_ID })
    } catch (error) {
      console.error('[Simulator] Match reset notification failed:', error)
    }
  }

  return restarted
}

/** Rebuild state from PostgreSQL so retries never trust possibly stale memory. */
async function recoverSimulatorState(): Promise<SimulatorState | null> {
  return prisma.$transaction(
    async (tx) => {
      const match = await tx.match.findUnique({
        where: { id: MATCH_ID },
        select: {
          status: true,
          simulatorPaused: true,
          currentInnings: true,
          runs: true,
          wickets: true,
          legalBalls: true,
          target: true,
          teamA: true,
          teamB: true,
        },
      })

      if (!match || match.status !== 'LIVE' || match.simulatorPaused) return null

      const innings = match.currentInnings
      const battingLineup = lineupForInnings(innings)

      if (innings === 2 && match.target === null) {
        throw new Error('Cannot resume the second innings without a target')
      }

      const battingTeam = innings === 1 ? match.teamA : match.teamB

      const balls = await tx.ball.findMany({
        where: { matchId: MATCH_ID, innings },
        orderBy: { seq: 'asc' },
        select: {
          seq: true,
          overNumber: true,
          striker: true,
          nonStriker: true,
          batterRuns: true,
          extraRuns: true,
          extraType: true,
          isLegalDelivery: true,
          isWicket: true,
          wicketType: true,
          dismissedBatter: true,
        },
      })

      const latestBall = balls.at(-1)

      const latestMatchBall = await tx.ball.findFirst({
        where: { matchId: MATCH_ID },
        orderBy: { seq: 'desc' },
        select: { seq: true },
      })

      if (!latestBall) {
        return {
          batting: initialBattingState(innings),
          innings,
          battingTeam,
          runs: match.runs,
          wickets: match.wickets,
          legalBalls: match.legalBalls,
          target: match.target,
          nextSeq: (latestMatchBall?.seq ?? 0) + 1,
        }
      }

      const wicketsBeforeLatest = balls
        .slice(0, -1)
        .filter((ball) => ball.isWicket).length

      const legalBallsInLatestOver = balls.filter(
        (ball) =>
          ball.overNumber === latestBall.overNumber &&
          ball.isLegalDelivery,
      ).length

      const battingBeforeLatest: BattingState = {
        striker: latestBall.striker,
        nonStriker: latestBall.nonStriker,
        nextBatterIndex: Math.min(
          2 + wicketsBeforeLatest,
          battingLineup.length,
        ),
        battingLineup,
      }

      const latestInput: DeliveryInput = {
        batterRuns: latestBall.batterRuns,
        extraRuns: latestBall.extraRuns,
        extraType:
          latestBall.extraType === 'PENALTY'
            ? 'NONE'
            : latestBall.extraType,
        isWicket: latestBall.isWicket,
        wicketType: latestBall.wicketType ?? undefined,
        dismissedBatter: latestBall.dismissedBatter ?? undefined,
      }

      const battingAfterLatest = advanceBattingState(
        battingBeforeLatest,
        {
          input: latestInput,
          // This simulator currently generates no byes or leg-byes.
          completedRuns: latestBall.batterRuns,
        },
        latestBall.isLegalDelivery && legalBallsInLatestOver === 6,
      )

      return {
        batting: { ...battingAfterLatest, battingLineup },
        innings,
        battingTeam,
        runs: match.runs,
        wickets: match.wickets,
        legalBalls: match.legalBalls,
        target: match.target,
        nextSeq: latestBall.seq + 1,
      }
    },
    TRANSACTION_OPTIONS,
  )
}

async function persistDelivery(
  ownerId: string,
  state: SimulatorState,
  input: DeliveryInput,
  batting: BattingState,
): Promise<PersistResult> {
  return prisma.$transaction(
    async (tx) => {
      const now = new Date()

      const lease = await tx.match.updateMany({
        where: {
          id: MATCH_ID,
          status: 'LIVE',
          simulatorPaused: false,
          simulatorLeaseId: ownerId,
          simulatorLeaseExpiresAt: { gt: now },
        },
        data: {
          simulatorLeaseExpiresAt: new Date(
            now.getTime() + LEASE_DURATION_MS,
          ),
        },
      })

      if (lease.count !== 1) return 'LEASE_LOST'

      const result = applyDelivery(
        {
          runs: state.runs,
          wickets: state.wickets,
          legalBalls: state.legalBalls,
        },
        input,
      )

      const lifecycle = getDeliveryLifecycle(
        state.innings,
        result.score,
        state.target,
      )

      const ball = await tx.ball.create({
        data: {
          matchId: MATCH_ID,
          seq: state.nextSeq,
          innings: state.innings,
          overNumber: result.overNumber,
          battingTeam: state.battingTeam,
          striker: batting.striker,
          nonStriker: batting.nonStriker,
          bowler:
            state.innings === 1 ? 'Mitchell Starc' : 'Jasprit Bumrah',
          batterRuns: result.batterRuns,
          extraRuns: result.extraRuns,
          totalRuns: result.totalRuns,
          extraType: result.extraType,
          isLegalDelivery: result.isLegalDelivery,
          isWicket: result.isWicket,
          wicketType: result.wicketType,
          dismissedBatter: result.dismissedBatter,
        },
      })

      // Enqueue AI commentary in the same transaction as the persisted ball.
      await tx.commentary.create({
        data: {
          matchId: MATCH_ID,
          ballId: ball.id,
          content: 'Generating match commentary...',
          status: 'PENDING',
        },
      })

      // Resolve predictions atomically when this delivery completes an over.
      if ((result.isLegalDelivery && result.score.legalBalls % 6 === 0) || lifecycle !== 'CONTINUE') {
        const overBalls = await tx.ball.findMany({
          where: { matchId: MATCH_ID, innings: state.innings, overNumber: result.overNumber },
          select: { totalRuns: true },
        })
        const overRuns = overBalls.reduce((sum, item) => sum + item.totalRuns, 0)
        const bucket = overRuns <= 5 ? 'RUNS_0_5' : overRuns <= 10 ? 'RUNS_6_10' : 'RUNS_11_15'
        const bucketIndex = (value: string) => value === 'RUNS_0_5' ? 0 : value === 'RUNS_6_10' ? 1 : 2
        const predictions = await tx.prediction.findMany({
          where: { matchId: MATCH_ID, innings: state.innings, overNumber: result.overNumber, resolvedAt: null },
          select: { id: true, predictedBucket: true },
        })
        for (const prediction of predictions) {
          const distance = Math.abs(bucketIndex(prediction.predictedBucket) - bucketIndex(bucket))
          const points = distance === 0 ? 10 : distance === 1 ? 3 : 0
          await tx.prediction.update({ where: { id: prediction.id }, data: { points, resolvedAt: now } })
        }
      }

      await tx.outboxEvent.create({
        data: {
          aggregateType: 'Match',
          aggregateId: MATCH_ID,
          eventType: 'ball',
          payload: {
            type: 'ball',
            matchId: MATCH_ID,
            seq: ball.seq,
            innings: ball.innings,
            ball: {
              id: ball.id,
              seq: ball.seq,
              innings: ball.innings,
              overNumber: ball.overNumber,
              battingTeam: ball.battingTeam,
              striker: ball.striker,
              nonStriker: ball.nonStriker,
              bowler: ball.bowler,
              batterRuns: ball.batterRuns,
              extraRuns: ball.extraRuns,
              totalRuns: ball.totalRuns,
              extraType: ball.extraType,
              isLegalDelivery: ball.isLegalDelivery,
              isWicket: ball.isWicket,
              wicketType: ball.wicketType,
              dismissedBatter: ball.dismissedBatter,
              createdAt: ball.createdAt.toISOString(),
            },
            score: {
              runs: result.score.runs,
              wickets: result.score.wickets,
              legalBalls: result.score.legalBalls,
            },
            matchCompleted: lifecycle === 'MATCH_COMPLETED',
          },
        },
      })

      if (lifecycle === 'START_SECOND_INNINGS' || lifecycle === 'MATCH_COMPLETED') {
        await tx.$executeRaw`
          INSERT INTO "InningsSummary" ("id", "matchId", "innings", "highlights", "status", "createdAt", "updatedAt")
          VALUES (${randomUUID()}, ${MATCH_ID}, ${state.innings}, '[]'::jsonb, 'PENDING'::"SummaryStatus", NOW(), NOW())
          ON CONFLICT ("matchId", "innings") DO NOTHING
        `
      }

      if (lifecycle === 'START_SECOND_INNINGS') {
        await tx.match.update({
          where: { id: MATCH_ID },
          data: {
            currentInnings: 2,
            runs: 0,
            wickets: 0,
            legalBalls: 0,
            target: result.score.runs + 1,
            status: 'LIVE',
          },
        })

        return 'INNINGS_CHANGED'
      }

      await tx.match.update({
        where: { id: MATCH_ID },
        data: {
          runs: result.score.runs,
          wickets: result.score.wickets,
          legalBalls: result.score.legalBalls,
          status:
            lifecycle === 'MATCH_COMPLETED' ? 'COMPLETED' : 'LIVE',
        },
      })

      return lifecycle === 'MATCH_COMPLETED'
        ? 'MATCH_COMPLETED'
        : 'PERSISTED'
    },
    TRANSACTION_OPTIONS,
  )
}

/** Runs one lease-owned session. Any thrown error escapes to the supervisor. */
async function runSession(
  ownerId: string,
  isStopped: () => boolean,
): Promise<SessionResult> {
  const lease = await acquireLease(ownerId)

  if (lease === 'NOT_LIVE') return 'NOT_LIVE'
  if (lease === 'BUSY') return 'RETRY'
  if (isStopped()) return 'STOPPED'

  const state = await recoverSimulatorState()
  if (!state) return 'NOT_LIVE'

  let nextDeliveryAt = performance.now() + TICK_INTERVAL_MS

  while (!isStopped()) {
    const waitMs = nextDeliveryAt - performance.now()
    if (waitMs > 0) await sleep(waitMs)
    if (isStopped()) return 'STOPPED'
    if (
      state.wickets >= 10 ||
      state.legalBalls >= MAX_LEGAL_BALLS ||
      (state.innings === 2 &&
        state.target !== null &&
        state.runs >= state.target)
    ) {
      return 'MATCH_COMPLETED'
    }

    const generated = generateDelivery(state.batting.striker)

    const result = applyDelivery(
      {
        runs: state.runs,
        wickets: state.wickets,
        legalBalls: state.legalBalls,
      },
      generated.input,
    )

    const overCompleted =
      result.isLegalDelivery && result.score.legalBalls % 6 === 0

    const nextBatting = advanceBattingState(
      state.batting,
      generated,
      overCompleted,
    )

    const persisted = await persistDelivery(
      ownerId,
      state,
      generated.input,
      state.batting,
    )

    if (persisted === 'LEASE_LOST') return 'RETRY'

    state.nextSeq += 1

    if (persisted === 'INNINGS_CHANGED') {
      state.innings = 2
      state.battingTeam = 'Australia'
      state.batting = initialBattingState(2)
      state.runs = 0
      state.wickets = 0
      state.legalBalls = 0
      state.target = result.score.runs + 1

      console.info(
        `[Simulator] Innings 1 complete. Australia target: ${state.target}`,
      )
    } else {
      state.runs = result.score.runs
      state.wickets = result.score.wickets
      state.legalBalls = result.score.legalBalls
      state.batting = {
        ...nextBatting,
        battingLineup: lineupForInnings(state.innings),
      }
    }

    if (persisted === 'MATCH_COMPLETED') {
      console.info('[Simulator] Match completed.')
      return 'MATCH_COMPLETED'
    }

    // Keep a 3-second start-to-start cadence when persistence is fast. If a
    // database operation overruns the deadline, schedule from completion
    // instead of catching up with a burst of immediately repeated deliveries.
    nextDeliveryAt += TICK_INTERVAL_MS
    if (nextDeliveryAt < performance.now()) {
      nextDeliveryAt = performance.now() + TICK_INTERVAL_MS
    }
  }

  return 'STOPPED'
}


export function startDemoSimulator(): () => Promise<void> {
  if (simulatorStarted) return async () => undefined

  simulatorStarted = true

  const ownerId = randomUUID()
  let stopped = false

  const runner = (async (): Promise<void> => {
    let consecutiveFailures = 0

    try {
      while (!stopped) {
        let sessionResult: SessionResult

        try {
          sessionResult = await runSession(ownerId, () => stopped)
        } catch (error) {
          consecutiveFailures += 1

          const delay = getSimulatorRetryDelay(
            consecutiveFailures,
            RETRY_BASE_DELAY_MS,
            RETRY_MAX_DELAY_MS,
          )

          console.error(
            `[Simulator] Session failed; retry ${consecutiveFailures} in ${delay}ms.`,
            error,
          )

          try {
            await releaseLease(ownerId)
          } catch (releaseError) {
            console.error(
              '[Simulator] Lease release failed:',
              releaseError,
            )
          }

          if (!stopped) await sleep(delay)
          continue
        }

        // Only an explicit server shutdown should terminate the supervisor.
        if (sessionResult === 'STOPPED') {
          break
        }

        // A completed match may be observed either directly after its final
        // delivery or later (for example, after this server process restarted).
        // Check PostgreSQL in both cases so the supervisor never depends on an
        // in-memory completion event to perform the automatic reset.
        if (
          sessionResult === 'NOT_LIVE' ||
          sessionResult === 'MATCH_COMPLETED'
        ) {
          try {
            await autoRestartCompletedMatch(ownerId, () => stopped)
          } catch (error) {
            console.error('[Simulator] Automatic match restart failed:', error)
          }

          try {
            await releaseLease(ownerId)
          } catch (error) {
            console.error(
              '[Simulator] Lease release failed:',
              error,
            )
          }

          consecutiveFailures = 0

          if (!stopped) {
            await sleep(LEASE_BUSY_RETRY_MS)
          }

          continue
        }

        if (sessionResult === 'RETRY') {
          consecutiveFailures += 1

          const delay = getSimulatorRetryDelay(
            consecutiveFailures,
            RETRY_BASE_DELAY_MS,
            RETRY_MAX_DELAY_MS,
          )

          console.warn(
            `[Simulator] Lease unavailable; retrying in ${delay}ms.`,
          )

          if (!stopped) await sleep(delay)
          continue
        }

        consecutiveFailures = 0
      }
    } finally {
      try {
        await releaseLease(ownerId)
      } catch (error) {
        console.error(
          '[Simulator] Final lease release failed:',
          error,
        )
      }

      simulatorStarted = false
    }
  })()

  return async (): Promise<void> => {
    stopped = true
    await runner
  }
}
