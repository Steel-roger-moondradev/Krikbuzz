
import { env } from '../../config/env.js'
import { prisma } from '../../config/prisma.js'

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
  }
}

interface GroqResponse {
  choices?: Array<{
    finish_reason?: string | null
    message?: {
      content?: string | null
      refusal?: string | null
    }
  }>
  error?: {
    message?: string
    type?: string
    code?: string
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

async function generateCommentary(job: CommentaryJob): Promise<string> {
  if (!env.GROQ_API_KEY) {
    throw new Error('GROQ_API_KEY is not configured')
  }

  const response = await fetch(
    'https://api.groq.com/openai/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GROQ_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: env.GROQ_MODEL,
        temperature: 0,
        max_tokens: 300,
        messages: [
          {
            role: 'system',
            content:
              'You are a precise live cricket commentator. Never fabricate match facts.',
          },
          {
            role: 'user',
            content: buildPrompt(job),
          },
        ],
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  )

  if (!response.ok) {
    const details = await response.text()

    throw new Error(
      `Groq API error (${response.status}): ${details.slice(0, 300)}`,
    )
  }

  const payload = (await response.json()) as GroqResponse
  const choice = payload.choices?.[0]
  const content = choice?.message?.content?.trim()

  if (!content) {
    const reason =
      payload.error?.message ??
      choice?.message?.refusal ??
      choice?.finish_reason ??
      'No content returned'

    throw new Error(`Groq returned empty commentary: ${reason}`)
  }

  return content.slice(0, 1_000)
}

async function processJob(job: CommentaryJob): Promise<void> {
  const ownedLock = await prisma.commentary.findUnique({
    where: { id: job.id },
    select: { lockedAt: true },
  })

  const lockTime = ownedLock?.lockedAt

  if (!lockTime) return

  try {
    const content = await generateCommentary(job)

    const result = await prisma.commentary.updateMany({
      where: {
        id: job.id,
        status: 'PROCESSING',
        lockedAt: lockTime,
      },
      data: {
        content,
        model: env.GROQ_MODEL,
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

  if (!env.GROQ_API_KEY) {
    console.warn(
      '[AI commentary] Worker disabled: GROQ_API_KEY is not configured',
    )
    return async () => undefined
  }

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
