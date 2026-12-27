
import { env } from '../../config/env.js'
import { prisma } from '../../config/prisma.js'
import { getAiProvider } from './ai.provider.js'
import { publishMatchEvent } from '../realtime/event-bus.js'

const POLL_INTERVAL_MS = 1_000
const LOCK_TIMEOUT_MS = 30_000
const REQUEST_TIMEOUT_MS = 10_000
const MAX_ATTEMPTS = 3
const RETRY_DELAYS_MS: number[] = [2_000, 5_000, 15_000]

interface CommentaryJob {
  id: string
  matchId: string
  ballId: string | null
  attempts: number
  ball: {
    innings: number
    overNumber: number
    battingTeam: string
    striker: string
    nonStriker: string
    bowler: string
    batterRuns: number
    extraRuns: number
    totalRuns: number
    extraType: string
    isWicket: boolean
    wicketType: string | null
    dismissedBatter: string | null
    seq: number
  } | null
  match: {
    title: string
    teamA: string
    teamB: string
    venue: string | null
    aiCommentaryEnabled: boolean
  }
}


let running = false
let workerPromise: Promise<void> | null = null

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

async function claimCommentaryJob(): Promise<CommentaryJob | null> {
  const now = new Date()
  const staleBefore = new Date(now.getTime() - LOCK_TIMEOUT_MS)

  const candidate = await prisma.commentary.findFirst({
    where: {
      OR: [
        { status: 'PENDING', availableAt: { lte: now } },
        { status: 'PROCESSING', lockedAt: { lte: staleBefore } },
      ],
    },
    orderBy: [{ availableAt: 'asc' }, { createdAt: 'asc' }],
    select: { id: true },
  })

  if (!candidate) return null

  const claimed = await prisma.commentary.updateMany({
    where: {
      id: candidate.id,
      OR: [
        { status: 'PENDING', availableAt: { lte: now } },
        { status: 'PROCESSING', lockedAt: { lte: staleBefore } },
      ],
    },
    data: {
      status: 'PROCESSING',
      lockedAt: now,
      attempts: { increment: 1 },
    },
  })

  if (claimed.count !== 1) return null

  return prisma.commentary.findUnique({
    where: { id: candidate.id },
    select: {
      id: true,
      matchId: true,
      ballId: true,
      attempts: true,
      ball: {
        select: {
          innings: true,
          overNumber: true,
          battingTeam: true,
          striker: true,
          nonStriker: true,
          bowler: true,
          batterRuns: true,
          extraRuns: true,
          totalRuns: true,
          extraType: true,
          isWicket: true,
          wicketType: true,
          dismissedBatter: true,
          seq: true,
        },
      },
      match: {
        select: {
          title: true,
          teamA: true,
          teamB: true,
          venue: true,
          aiCommentaryEnabled: true,
        },
      },
    },
  })
}

function buildPrompt(job: CommentaryJob): string {
  if (!job.ball) {
    throw new Error('Commentary job has no associated ball')
  }

  const b = job.ball

  return [
    'Generate one concise, factual cricket commentary line (maximum two sentences).',
    'Use only the supplied facts. Do not invent reactions, field placements, match events or statistics.',
    `Match: ${job.match.title} (${job.match.teamA} vs ${job.match.teamB})`,
    `Venue: ${job.match.venue ?? 'Unknown'}`,
    `Innings: ${b.innings}; sequence: ${b.seq}; over: ${b.overNumber}`,
    `Batting team: ${b.battingTeam}`,
    `Striker: ${b.striker}; non-striker: ${b.nonStriker}; bowler: ${b.bowler}`,
    `Batter runs: ${b.batterRuns}; extras: ${b.extraRuns}; total delivery runs: ${b.totalRuns}; extra type: ${b.extraType}`,
    `Wicket: ${b.isWicket ? `Yes (${b.wicketType ?? 'type unknown'}; dismissed: ${b.dismissedBatter ?? 'unknown'})` : 'No'}`,
    'Return commentary text only.',
  ].join('\n')
}

function deterministicCommentary(job: CommentaryJob): string {
  const ball = job.ball
  if (!ball) return 'Delivery details are unavailable.'
  const delivery = ball.extraType !== 'NONE' ? `${ball.totalRuns} run(s), including ${ball.extraType.toLowerCase().replaceAll('_', ' ')}` : `${ball.totalRuns} run(s)`
  if (ball.isWicket) {
    return `Wicket: ${ball.dismissedBatter ?? ball.striker} was dismissed by ${ball.bowler}. ${delivery} on this delivery.`
  }
  if (ball.totalRuns === 0) return `${ball.bowler} to ${ball.striker}: no runs from the delivery.`
  return `${ball.bowler} to ${ball.striker}: ${delivery}.`
}

async function generateCommentary(job: CommentaryJob): Promise<{ content: string; model: string }> {
  if (!job.ball) throw new Error('Commentary job has no associated ball')
  const currentSettings = await prisma.match.findUnique({ where: { id: job.matchId }, select: { aiCommentaryEnabled: true } })
  if (currentSettings?.aiCommentaryEnabled === true && env.GROQ_COMMENTARY_SUMMARY_API_KEY) {
    try {
      return { content: await getAiProvider().generateCommentary(buildPrompt(job)), model: env.GROQ_COMMENTARY_SUMMARY_MODEL }
    } catch (error) {
      console.warn('[AI commentary] Provider failed; using deterministic fallback:', error instanceof Error ? error.message : 'unknown error')
    }
  }
  return { content: deterministicCommentary(job), model: 'deterministic-fallback' }
}

async function processJob(job: CommentaryJob): Promise<void> {
  const ownedLock = await prisma.commentary.findUnique({
    where: { id: job.id },
    select: { lockedAt: true },
  })

  const lockTime = ownedLock?.lockedAt

  if (!lockTime) return

  try {
    const generated = await generateCommentary(job)

    const result = await prisma.commentary.updateMany({
      where: {
        id: job.id,
        status: 'PROCESSING',
        lockedAt: lockTime,
      },
      data: {
        content: generated.content,
        model: generated.model,
        status: 'COMPLETED',
        lockedAt: null,
        lastError: null,
      },
    })

    if (result.count !== 1) {
      console.warn(
        `[AI commentary] Job ${job.id} completed generation but lost lock ownership before persistence`,
      )
      return
    }

    const completed = await prisma.commentary.findUnique({
      where: { id: job.id },
      select: {
        id: true, matchId: true, content: true, model: true, createdAt: true,
        ball: { select: { id: true, seq: true, innings: true, overNumber: true, totalRuns: true, isWicket: true, striker: true, bowler: true } },
      },
    })
    if (completed) {
      await publishMatchEvent({
        type: 'commentary',
        matchId: completed.matchId,
        commentary: { ...completed, createdAt: completed.createdAt.toISOString() },
      })
    }
    console.log(`[AI commentary] Completed ${job.id}`)
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'Unknown commentary error'

    const retry = job.attempts < MAX_ATTEMPTS

    const delay: number =
      RETRY_DELAYS_MS[job.attempts - 1] ??
      RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1] ??
      15_000

    const result = await prisma.commentary.updateMany({
      where: {
        id: job.id,
        status: 'PROCESSING',
        lockedAt: lockTime,
      },
      data: {
        status: retry ? 'PENDING' : 'FAILED',
        availableAt: new Date(Date.now() + delay),
        lockedAt: null,
        lastError: message.slice(0, 1_000),
      },
    })

    if (result.count === 1) {
      console.error(
        `[AI commentary] ${job.id} failed (${job.attempts}/${MAX_ATTEMPTS}): ${message}`,
      )
    } else {
      console.warn(
        `[AI commentary] ${job.id} failed but its lock is no longer owned by this worker`,
      )
    }
  }
}

async function workerLoop(): Promise<void> {
  while (running) {
    try {
      const job = await claimCommentaryJob()

      if (job) {
        await processJob(job)
      } else {
        await sleep(POLL_INTERVAL_MS)
      }
    } catch (error) {
      console.error('[AI commentary] Worker loop error:', error)
      await sleep(POLL_INTERVAL_MS)
    }
  }
}

export function startCommentaryWorker(): () => Promise<void> {
  if (running) return stopCommentaryWorker

  running = true
  workerPromise = workerLoop()

  console.log('[AI commentary] Worker started')

  return stopCommentaryWorker
}

async function stopCommentaryWorker(): Promise<void> {
  running = false

  if (workerPromise) {
    await workerPromise
    workerPromise = null
  }

  console.log('[AI commentary] Worker stopped')
}
