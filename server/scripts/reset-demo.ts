
import { disconnectDatabase, prisma } from '../src/config/prisma.js'

async function main(): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      const match = await tx.match.findUnique({
        where: { id: 'demo' },
        select: { id: true },
      })

      if (!match) {
        throw new Error('Demo match not found. Run the Prisma seed first.')
      }

      // Pause and revoke the lease while holding the match row lock so no
      // concurrent simulator tick can recreate a ball during reset.
      await tx.match.update({
        where: { id: 'demo' },
        data: {
          simulatorPaused: true,
          simulatorLeaseId: null,
          simulatorLeaseExpiresAt: null,
        },
      })

      // Clear demo commentary and community activity.
      await tx.commentary.deleteMany({
        where: { matchId: 'demo' },
      })

      await tx.chatMessage.deleteMany({
        where: { matchId: 'demo' },
      })

      await tx.prediction.deleteMany({
        where: { matchId: 'demo' },
      })

      // Remove summaries and persisted deliveries.
      await tx.inningsSummary.deleteMany({
        where: { matchId: 'demo' },
      })

      await tx.ball.deleteMany({
        where: { matchId: 'demo' },
      })

      // Remove stale events so old deliveries are not published
      // after the match sequence is reset.
      await tx.outboxEvent.deleteMany({
        where: {
          aggregateType: 'Match',
          aggregateId: 'demo',
        },
      })

      // Restore the demo match to its initial state.
      await tx.match.update({
        where: { id: 'demo' },
        data: {
          status: 'LIVE',
          simulatorPaused: true,
          aiEnabled: false,
          currentInnings: 1,
          runs: 0,
          wickets: 0,
          legalBalls: 0,
          target: null,
          simulatorLeaseId: null,
          simulatorLeaseExpiresAt: null,
        },
      })
    },
    {
      maxWait: 15_000,
      timeout: 30_000,
    },
  )

  console.log('Demo match reset: India vs Australia, innings 1, 0/0.')
}

main()
  .catch((error: unknown) => {
    console.error('Failed to reset demo match:', error)
    process.exitCode = 1
  })
  .finally(async () => {
    await disconnectDatabase()
  })
