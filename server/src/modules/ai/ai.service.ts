import { env } from '../../config/env.js'
import { prisma } from '../../config/prisma.js'
import { ApiError } from '../../middleware/error.middleware.js'

interface GroqAnswer {
  choices?: Array<{ message?: { content?: string | null } }>
}

export async function getCommentary(matchId: string) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  })
  if (!match) throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match not found')

  return prisma.commentary.findMany({
    where: { matchId, status: 'COMPLETED' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 30,
    select: {
      id: true,
      content: true,
      model: true,
      createdAt: true,
      ball: {
        select: {
          id: true,
          seq: true,
          innings: true,
          overNumber: true,
          totalRuns: true,
          isWicket: true,
          striker: true,
          bowler: true,
        },
      },
    },
  }).then((rows) => rows.reverse())
}

export async function askMatch(matchId: string, question: string) {
  if (!env.GROQ_API_KEY) {
    throw new ApiError(503, 'AI_UNAVAILABLE', 'AI match assistant is not configured')
  }

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      title: true,
      teamA: true,
      teamB: true,
      venue: true,
      status: true,
      currentInnings: true,
      runs: true,
      wickets: true,
      legalBalls: true,
      target: true,
    },
  })
  if (!match) throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match not found')

  const [recentBalls, recentCommentary] = await Promise.all([
    prisma.ball.findMany({
      where: { matchId },
      orderBy: { seq: 'desc' },
      take: 12,
      select: {
        seq: true, innings: true, overNumber: true, battingTeam: true,
        striker: true, nonStriker: true, bowler: true, batterRuns: true,
        extraRuns: true, totalRuns: true, extraType: true, isWicket: true,
        wicketType: true, dismissedBatter: true,
      },
    }),
    prisma.commentary.findMany({
      where: { matchId, status: 'COMPLETED' },
      orderBy: { createdAt: 'desc' },
      take: 8,
      select: { content: true },
    }),
  ])

  const context = {
    match,
    recentBalls: recentBalls.reverse(),
    recentCommentary: recentCommentary.reverse().map((item) => item.content),
  }

  let response: Response
  try {
    response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GROQ_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: env.GROQ_MODEL,
        temperature: 0.2,
        max_tokens: 300,
        messages: [
          {
            role: 'system',
            content: [
              'You are Krikbuzz Live, a cricket match assistant.',
              'Answer using only the supplied match context.',
              'Never invent statistics, events, player details or ball outcomes.',
              'If the context does not contain the answer, say that the available match data is insufficient.',
              'Be concise and distinguish confirmed facts from reasonable interpretation.',
            ].join(' '),
          },
          {
            role: 'user',
            content: `MATCH CONTEXT:\n${JSON.stringify(context)}\n\nQUESTION:\n${question}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(12_000),
    })
  } catch {
    throw new ApiError(503, 'AI_UNAVAILABLE', 'AI assistant request timed out or failed')
  }

  if (!response.ok) {
    throw new ApiError(503, 'AI_PROVIDER_ERROR', 'AI assistant is temporarily unavailable')
  }

  const payload = (await response.json()) as GroqAnswer
  const answer = payload.choices?.[0]?.message?.content?.trim()
  if (!answer) {
    throw new ApiError(503, 'AI_INVALID_RESPONSE', 'AI assistant returned an empty response')
  }

  return { answer, model: env.GROQ_MODEL }
}
