
import Redis from 'ioredis'
import { env } from '../../config/env.js'
import { prisma } from '../../config/prisma.js'
import { ApiError } from '../../middleware/error.middleware.js'
import { publishMatchEvent } from '../realtime/event-bus.js'

type PredictionBucket =
  | 'RUNS_0_5'
  | 'RUNS_6_10'
  | 'RUNS_11_15'
  | 'RUNS_16_PLUS'

type ModerationDecision = 'ALLOW' | 'REJECT'

const bucketForRuns = (runs: number): PredictionBucket =>
  runs <= 5
    ? 'RUNS_0_5'
    : runs <= 10
      ? 'RUNS_6_10'
      : runs <= 15
        ? 'RUNS_11_15'
        : 'RUNS_16_PLUS'

const pointsFor = (predicted: PredictionBucket, actual: number) =>
  predicted === bucketForRuns(actual) ? 10 : 0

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

async function enforceChatRateLimit(userId: string): Promise<void> {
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

async function moderateText(text: string): Promise<boolean> {
  if (!env.GROQ_API_KEY) {
    // Development fallback only. Configure GROQ_API_KEY in production.
    return !/\b(idiot|moron|stupid|fuck\w*|shit\w*|racist\w*)\b/i.test(text)
  }

  try {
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
          max_tokens: 64,
          reasoning_effort: 'low',
          reasoning_format: 'hidden',
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'chat_moderation',
              strict: true,
              schema: {
                type: 'object',
                properties: {
                  decision: {
                    type: 'string',
                    enum: ['ALLOW', 'REJECT'],
                  },
                },
                required: ['decision'],
                additionalProperties: false,
              },
            },
          },
          messages: [
            {
              role: 'system',
              content: [
                'You are a strict sports community moderation classifier.',
                'Classify the user message for a cricket discussion platform.',
                'ALLOW ordinary cricket discussion, match opinions, predictions,',
                'greetings, and respectful disagreement.',
                'REJECT harassment, hate speech, threats, sexual content,',
                'personal information, and abusive profanity.',
                'Return the decision using the required JSON schema.',
              ].join(' '),
            },
            {
              role: 'user',
              content: text,
            },
          ],
        }),
        signal: AbortSignal.timeout(5_000),
      },
    )

    if (!response.ok) {
      throw new ApiError(
        503,
        'MODERATION_UNAVAILABLE',
        'Chat moderation is temporarily unavailable',
      )
    }

    const payload = (await response.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null
        }
      }>
    }

    const content = payload.choices?.[0]?.message?.content

    if (!content) {
      throw new ApiError(
        503,
        'MODERATION_INVALID_RESPONSE',
        'Chat moderation returned an invalid response',
      )
    }

    let result: { decision?: ModerationDecision }

    try {
      result = JSON.parse(content) as {
        decision?: ModerationDecision
      }
    } catch {
      throw new ApiError(
        503,
        'MODERATION_INVALID_RESPONSE',
        'Chat moderation returned an invalid response',
      )
    }

    if (result.decision !== 'ALLOW' && result.decision !== 'REJECT') {
      throw new ApiError(
        503,
        'MODERATION_INVALID_RESPONSE',
        'Chat moderation returned an invalid decision',
      )
    }

    return result.decision === 'ALLOW'
  } catch (error) {
    if (error instanceof ApiError) {
      throw error
    }

    throw new ApiError(
      503,
      'MODERATION_UNAVAILABLE',
      'Chat moderation is temporarily unavailable',
    )
  }
}

export async function createPrediction(
  userId: string,
  matchId: string,
  input: {
    innings: number
    over: number
    bucket: PredictionBucket
  },
) {
  try {
    return await prisma.$transaction(
      async (tx) => {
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
          throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match not found')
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

        const expectedOver = Math.floor(match.legalBalls / 6) + 1

        if (
          input.over !== expectedOver ||
          match.legalBalls % 6 !== 0
        ) {
          throw new ApiError(
            409,
            'PREDICTION_LOCKED',
            'Predictions close when an over begins',
          )
        }

        const existingBall = await tx.ball.findFirst({
          where: {
            matchId,
            innings: input.innings,
            overNumber: input.over,
          },
          select: { id: true },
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
            predictedBucket: input.bucket,
          },
        })
      },
      {
        isolationLevel: 'Serializable',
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
    throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match not found')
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
    throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match not found')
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
        select: { id: true, name: true },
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
    select: { id: true },
  })

  if (!match) {
    throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match not found')
  }

  await enforceChatRateLimit(userId)

  if (!(await moderateText(text))) {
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
        select: { name: true },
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
          points: pointsFor(prediction.predictedBucket, runs),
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
