
import { Redis } from 'ioredis'
import { env } from '../../config/env.js'
import { prisma } from '../../config/prisma.js'
import { ApiError } from '../../middleware/error.middleware.js'
import { publishMatchEvent } from '../realtime/event-bus.js'
import { getAiProvider } from '../ai/ai.provider.js'

type PublicPredictionBucket = '0-5' | '6-10' | '11+'
type DbPredictionBucket =
  | 'RUNS_0_5'
  | 'RUNS_6_10'
  | 'RUNS_11_15'
  | 'RUNS_16_PLUS'

const toDbBucket = (
  bucket: PublicPredictionBucket,
): DbPredictionBucket => {
  if (bucket === '0-5') return 'RUNS_0_5'
  if (bucket === '6-10') return 'RUNS_6_10'
  return 'RUNS_11_15'
}

const bucketIndex = (bucket: DbPredictionBucket): number => {
  if (bucket === 'RUNS_0_5') return 0
  if (bucket === 'RUNS_6_10') return 1
  return 2
}

const bucketForRuns = (runs: number): DbPredictionBucket =>
  runs <= 5
    ? 'RUNS_0_5'
    : runs <= 10
      ? 'RUNS_6_10'
      : 'RUNS_11_15'

const pointsFor = (
  predicted: DbPredictionBucket,
  actualRuns: number,
): number => {
  const distance = Math.abs(
    bucketIndex(predicted) -
      bucketIndex(bucketForRuns(actualRuns)),
  )

  return distance === 0 ? 10 : distance === 1 ? 3 : 0
}

let rateRedis: Redis | null = null

if (env.REDIS_URL) {
  rateRedis = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 1,
    lazyConnect: true,
  })

  rateRedis.on('error', (error) =>
    console.error('[Chat rate limiter]', error.message),
  )

  void rateRedis.connect().catch(() => undefined)
}

const localWindows = new Map<string, number[]>()

async function enforceChatRateLimit(
  userId: string,
): Promise<void> {
  const key = `krikbuzz:chat:${userId}`

  if (env.REDIS_URL && rateRedis?.status !== 'ready') {
    throw new ApiError(
      503,
      'RATE_LIMITER_UNAVAILABLE',
      'Chat rate limiting is temporarily unavailable',
    )
  }

  if (rateRedis?.status === 'ready') {
    const now = Date.now()

    const result = await rateRedis.eval(
      `local k=KEYS[1]
       local now=tonumber(ARGV[1])
       redis.call('ZREMRANGEBYSCORE',k,0,now-10000)
       local n=redis.call('ZCARD',k)
       if n>=5 then return 0 end
       redis.call('ZADD',k,now,ARGV[2])
       redis.call('PEXPIRE',k,11000)
       return 1`,
      1,
      key,
      String(now),
      `${now}:${Math.random()}`,
    )

    if (Number(result) !== 1) {
      throw new ApiError(
        429,
        'CHAT_RATE_LIMIT',
        'Maximum five messages per ten seconds',
      )
    }

    return
  }

  const now = Date.now()

  const recent = (localWindows.get(key) ?? []).filter(
    (time) => now - time < 10_000,
  )

  if (recent.length >= 5) {
    throw new ApiError(
      429,
      'CHAT_RATE_LIMIT',
      'Maximum five messages per ten seconds',
    )
  }

  recent.push(now)
  localWindows.set(key, recent)
}

function deterministicModerationReject(text: string): boolean {
  const normalized = text.toLowerCase().replace(/\s+/g, ' ').trim()
  const abusivePatterns = [
    /\b(idiot|moron|stupid|loser|trash|dumbass)\b/i,
    /\b(fuck|fucking|shit|bullshit|bitch|asshole)\b/i,
    /\b(kill you|i will kill|go die|hope you die|rape)\b/i,
    /\b(hate speech|racial slur)\b/i,
  ]
  const exposesPersonalInfo = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(text)
    || /(?:\+?\d[\d .()-]{8,}\d)/.test(text)
  return exposesPersonalInfo || abusivePatterns.some((pattern) => pattern.test(normalized))
}

async function moderateText(text: string): Promise<boolean> {
  if (!env.GROQ_CHAT_ASK_API_KEY) {
    console.warn('[Chat moderation] Critical Groq account is not configured; deterministic moderation fallback used')
    return !deterministicModerationReject(text)
  }

  try {
    return (await getAiProvider().moderateChat(text)) === 'ALLOW'
  } catch (error) {
    console.warn('[Chat moderation] Provider unavailable; deterministic moderation fallback used:', error instanceof Error ? error.message : 'unknown error')
    return !deterministicModerationReject(text)
  }
}


export async function createPrediction(
  userId: string,
  matchId: string,
  input: {
    innings: number
    over: number
    bucket: PublicPredictionBucket
  },
) {
  try {
    return await prisma.$transaction(
      async (tx) => {
        // Serialize prediction submissions with simulator delivery writes.
        // The simulator also locks/updates this Match row in its transaction.
        const matches = await tx.$queryRaw<
          Array<{
            id: string
            status: string
            currentInnings: number
          }>
        >`
          SELECT id, status, "currentInnings"
          FROM "Match"
          WHERE id = ${matchId}
          FOR UPDATE
        `

        const match = matches[0]

        if (!match) {
          throw new ApiError(
            404,
            'MATCH_NOT_FOUND',
            'Match not found',
          )
        }

        if (match.status !== 'LIVE') {
          throw new ApiError(
            409,
            'MATCH_NOT_LIVE',
            'Predictions are available only during a live match',
          )
        }

        if (input.innings !== match.currentInnings) {
          throw new ApiError(
            409,
            'INNINGS_MISMATCH',
            'Prediction innings is not current',
          )
        }

        // The latest persisted delivery identifies the over currently
        // in progress. This includes wides and no-balls.
        const latestBall = await tx.ball.findFirst({
          where: {
            matchId,
            innings: match.currentInnings,
          },
          orderBy: {
            seq: 'desc',
          },
          select: {
            overNumber: true,
          },
        })

        // `overNumber` is the persisted one-based over key used by Ball and Prediction.
        // Before the first delivery, fans predict key 1 (cricket notation 0.1–0.6).
        // Once an over has started, fans predict the following over.
        // Example: while Ball.overNumber is 3, predict key 4 (cricket notation 3.1–3.6).
        // The final prediction window is key 20 (19.1–19.6). Predictions close when key 20 starts.
        const expectedOver = latestBall
          ? latestBall.overNumber + 1
          : 1

        if (expectedOver > 20) {
          throw new ApiError(
            409,
            'PREDICTION_CLOSED',
            'Predictions are closed because Over 20 has already started.',
          )
        }

        if (input.over !== expectedOver) {
          throw new ApiError(
            409,
            'PREDICTION_LOCKED',
            `Predictions are currently open for upcoming over ${expectedOver}`,
          )
        }

        // Defensive check: never accept a prediction after any delivery
        // of its target over has been persisted.
        const existingBall = await tx.ball.findFirst({
          where: {
            matchId,
            innings: match.currentInnings,
            overNumber: input.over,
          },
          select: {
            id: true,
          },
        })

        if (existingBall) {
          throw new ApiError(
            409,
            'PREDICTION_LOCKED',
            'This over has already started',
          )
        }

        return tx.prediction.create({
          data: {
            userId,
            matchId,
            innings: input.innings,
            overNumber: input.over,
            predictedBucket: toDbBucket(input.bucket),
          },
        })
      },
      {
        isolationLevel: 'ReadCommitted',
        maxWait: 10_000,
        timeout: 15_000,
      },
    )
  } catch (error) {
    if (error instanceof ApiError) {
      throw error
    }

    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2002'
    ) {
      throw new ApiError(
        409,
        'DUPLICATE_PREDICTION',
        'You have already predicted this over',
      )
    }

    throw error
  }
}


export async function getLeaderboard(matchId: string) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  })

  if (!match) {
    throw new ApiError(
      404,
      'MATCH_NOT_FOUND',
      'Match not found',
    )
  }

  const rows = await prisma.prediction.groupBy({
    by: ['userId'],
    where: { matchId },
    _sum: { points: true },
    _count: { _all: true },
    orderBy: [
      { _sum: { points: 'desc' } },
      { userId: 'asc' },
    ],
  })

  const users = await prisma.user.findMany({
    where: {
      id: { in: rows.map((row) => row.userId) },
    },
    select: {
      id: true,
      name: true,
    },
  })

  const names = new Map(
    users.map((user) => [user.id, user.name]),
  )

  return rows.map((row, index) => ({
    rank: index + 1,
    userId: row.userId,
    name: names.get(row.userId) ?? 'Fan',
    points: row._sum.points ?? 0,
    predictions: row._count._all,
  }))
}

export async function listChat(matchId: string) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  })

  if (!match) {
    throw new ApiError(
      404,
      'MATCH_NOT_FOUND',
      'Match not found',
    )
  }

  const messages = await prisma.chatMessage.findMany({
    where: {
      matchId,
      moderationStatus: 'APPROVED',
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      user: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  })

  return messages.reverse().map((message) => ({
    id: message.id,
    userId: message.userId,
    userName: message.user.name,
    text: message.text,
    createdAt: message.createdAt,
  }))
}

export async function createChatMessage(
  userId: string,
  matchId: string,
  text: string,
) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, aiChatModerationEnabled: true },
  })

  if (!match) {
    throw new ApiError(
      404,
      'MATCH_NOT_FOUND',
      'Match not found',
    )
  }

  await enforceChatRateLimit(userId)

  // Chat is unmoderated only when its dedicated moderation toggle is OFF.
  if (match.aiChatModerationEnabled && !(await moderateText(text))) {
    throw new ApiError(
      422,
      'CHAT_REJECTED',
      'Message rejected by community moderation',
    )
  }

  const saved = await prisma.chatMessage.create({
    data: {
      userId,
      matchId,
      text,
      moderationStatus: 'APPROVED',
    },
    include: {
      user: {
        select: {
          name: true,
        },
      },
    },
  })

  const message = {
    id: saved.id,
    userId,
    userName: saved.user.name,
    text: saved.text,
    createdAt: saved.createdAt.toISOString(),
  }

  await publishMatchEvent({
    type: 'chat',
    matchId,
    message,
  })

  return message
}

export async function resolveCompletedOver(
  matchId: string,
  innings: number,
  overNumber: number,
) {
  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      innings,
      overNumber,
    },
    select: {
      totalRuns: true,
      isLegalDelivery: true,
    },
  })

  const legal = balls.filter(
    (ball) => ball.isLegalDelivery,
  ).length

  if (legal < 6) {
    return
  }

  const runs = balls.reduce(
    (sum, ball) => sum + ball.totalRuns,
    0,
  )

  const predictions = await prisma.prediction.findMany({
    where: {
      matchId,
      innings,
      overNumber,
      resolvedAt: null,
    },
  })

  await prisma.$transaction(
    predictions.map((prediction) =>
      prisma.prediction.update({
        where: { id: prediction.id },
        data: {
          points: pointsFor(
            prediction.predictedBucket,
            runs,
          ),
          resolvedAt: new Date(),
        },
      }),
    ),
  )
}

export async function closeCommunityResources(): Promise<void> {
  if (rateRedis) {
    await rateRedis.quit().catch(() => undefined)
  }
}
