
import { prisma, disconnectDatabase } from '../src/config/prisma.js'

async function main() {
  const match = await prisma.match.upsert({
    where: { id: 'demo' },
    update: {},
    create: {
      id: 'demo',
      title: 'India vs Australia',
      teamA: 'India',
      teamB: 'Australia',
      teamAShort: 'IND',
      teamBShort: 'AUS',
      venue: 'Demo Cricket Stadium',
      status: 'LIVE',
      startTime: new Date(),
      currentInnings: 1,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
    },
  })

  console.log('Demo match seeded:', match.id)
}

main()
  .catch((error: unknown) => {
    console.error('Failed to seed demo match:', error)
    process.exitCode = 1
  })
  .finally(async () => {
    await disconnectDatabase()
  })
