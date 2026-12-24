import { prisma, disconnectDatabase } from '../src/config/prisma.js'

async function main() {
  const id = 'day3-community-test'

  const existing = await prisma.match.findUnique({ where: { id } })

  if (existing) {
    throw new Error(`Match ${id} already exists. Refusing to overwrite it.`)
  }

  const match = await prisma.match.create({
    data: {
      id,
      title: 'Community API Test Match',
      teamA: 'India',
      teamB: 'Australia',
      teamAShort: 'IND',
      teamBShort: 'AUS',
      venue: 'Test Ground',
      status: 'LIVE',
      startTime: new Date(),
      currentInnings: 1,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      target: null,
    },
  })

  console.log('Test match created:', {
    id: match.id,
    status: match.status,
    innings: match.currentInnings,
    score: `${match.runs}/${match.wickets}`,
    legalBalls: match.legalBalls,
  })
}

main()
  .catch((error: unknown) => {
    console.error('Failed to create test match:', error)
    process.exitCode = 1
  })
  .finally(async () => {
    await disconnectDatabase()
  })
