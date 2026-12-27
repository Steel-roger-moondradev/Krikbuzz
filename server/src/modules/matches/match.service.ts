
import { prisma } from '../../config/prisma.js'
import { ApiError } from '../../middleware/error.middleware.js'

type MatchStatus = 'SCHEDULED' | 'LIVE' | 'COMPLETED' | 'ABANDONED'

export async function getMatches(
  status?: MatchStatus,
  limit = 20,
) {
  return prisma.match.findMany({
    where: status ? { status } : undefined,
    orderBy: [
      { startTime: 'desc' },
      { id: 'asc' },
    ],
    take: limit,
    select: {
      id: true,
      title: true,
      teamA: true,
      teamB: true,
      teamAShort: true,
      teamBShort: true,
      venue: true,
      status: true,
      simulatorPaused: true,
      aiChatModerationEnabled: true,
      aiAskEnabled: true,
      aiCommentaryEnabled: true,
      aiInningsSummaryEnabled: true,
      startTime: true,
      currentInnings: true,
      runs: true,
      wickets: true,
      legalBalls: true,
      target: true,
    },
  })
}

export async function getMatchById(id: string) {
  const match = await prisma.match.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      teamA: true,
      teamB: true,
      teamAShort: true,
      teamBShort: true,
      venue: true,
      status: true,
      simulatorPaused: true,
      aiChatModerationEnabled: true,
      aiAskEnabled: true,
      aiCommentaryEnabled: true,
      aiInningsSummaryEnabled: true,
      startTime: true,
      currentInnings: true,
      runs: true,
      wickets: true,
      legalBalls: true,
      target: true,
      createdAt: true,
      updatedAt: true,
    },
  })

  if (!match) {
    throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match not found')
  }

  return match
}

export async function getBallHistory(
  matchId: string,
  since: number,
  limit: number,
) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  })

  if (!match) {
    throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match not found')
  }

  // Fetch one extra record to determine whether another page exists.
  const results = await prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: since },
    },
    orderBy: { seq: 'asc' },
    take: limit + 1,
  })

  const hasMore = results.length > limit
  const balls = hasMore ? results.slice(0, limit) : results

  return {
    matchId,
    balls,
    nextSince: balls.length > 0
      ? balls[balls.length - 1]!.seq
      : since,
    hasMore,
  }
}

