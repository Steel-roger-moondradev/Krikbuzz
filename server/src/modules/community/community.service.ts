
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
        const isolation = await tx.$queryRaw<
          Array<{ transaction_isolation: string }>
        >`SHOW transaction_isolation`

        console.info(
          '[Prediction transaction isolation]',
          isolation[0]?.transaction_isolation ?? 'unknown',
        )

        // Lock the match row to coordinate prediction eligibility
        // with the live simulator.
        const matches = await tx.$queryRaw<
          Array<{
            id: string
            status: string
            currentInnings: number
            legalBalls: number
          }>
        >`
          SELECT id, status, "currentInnings", "legalBalls"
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

        // IMPORTANT:
        // Predictions always target the upcoming over.
        //
        // legalBalls = 0  -> Over 1
        // legalBalls = 1  -> Over 2
        // legalBalls = 5  -> Over 2
        // legalBalls = 6  -> Over 2
        // legalBalls = 8  -> Over 3
        // legalBalls = 12 -> Over 3
        //
        // Wides and no-balls do not increment legalBalls.
        const expectedOver =
          Math.ceil(match.legalBalls / 6) + 1

        console.info('[Prediction eligibility]', {
          matchId,
          status: match.status,
          requestedInnings: input.innings,
          currentInnings: match.currentInnings,
          requestedOver: input.over,
          expectedOver,
          legalBalls: match.legalBalls,
        })

        if (input.over !== expectedOver) {
          throw new ApiError(
            409,
            'PREDICTION_LOCKED',
            `Predictions are currently open for upcoming over ${expectedOver}`,
          )
        }

        // Never accept a prediction if the first delivery
        // of the target over has already been recorded.
        const existingBall = await tx.ball.findFirst({
          where: {
            matchId,
            innings: input.innings,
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

        // Database uniqueness constraints still protect against
        // duplicate predictions by the same user.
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
