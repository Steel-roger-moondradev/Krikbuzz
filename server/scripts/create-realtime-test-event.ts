
import { prisma, disconnectDatabase } from '../src/config/prisma.js'

async function main() {
  const matchId = 'day3-realtime-test'

  await prisma.$transaction(
    async (tx) => {
      const match = await tx.match.findUnique({
        where: { id: matchId },
      })

      if (!match) {
        throw new Error('Test match not found')
      }

      if (match.status !== 'LIVE') {
        throw new Error('Test match is not LIVE')
      }

      const existing = await tx.ball.findFirst({
        where: { matchId },
      })

      if (existing) {
        throw new Error('Test match already contains a ball')
      }

      const ball = await tx.ball.create({
        data: {
          matchId,
          seq: 1,
          innings: 1,
          overNumber: 1,
          battingTeam: 'India',
          striker: 'Rohit Sharma',
          nonStriker: 'Shubman Gill',
          bowler: 'Mitchell Starc',
          batterRuns: 1,
          extraRuns: 0,
          totalRuns: 1,
          extraType: 'NONE',
          isLegalDelivery: true,
          isWicket: false,
        },
      })

      const score = {
        runs: 1,
        wickets: 0,
        legalBalls: 1,
      }

      await tx.match.update({
        where: { id: matchId },
        data: score,
      })

      const event = {
        type: 'ball' as const,
        matchId,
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
        score,
      }

      await tx.outboxEvent.create({
        data: {
          aggregateType: 'match',
          aggregateId: matchId,
          eventType: 'ball',
          payload: event,
        },
      })

      console.log('Ball and outbox event committed:', {
        matchId,
        seq: ball.seq,
        score,
      })
    },
    {
      maxWait: 15_000,
      timeout: 30_000,
    },
  )
}

main()
  .catch((error) => {
    console.error('Failed to create realtime test event:', error)
    process.exitCode = 1
  })
  .finally(async () => {
    await disconnectDatabase()
  })
