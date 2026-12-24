import { prisma, disconnectDatabase } from '../src/config/prisma.js'

async function main() {
  const id = 'day3-realtime-test'

  const existing = await prisma.match.findUnique({ where: { id } })

  if (existing) {
    throw new Error(`Match ${id} already exists. Refusing to overwrite it.`)
  }

  const match = await prisma.match.create({
    data: {
      id,
      title: 'Day 3 Realtime Test',
      teamA: 'India',
      teamB: 'Australia',
      teamAShort: 'IND',
      teamBShort: 'AUS',
      venue: 'Realtime Test Ground',
      status: 'LIVE',
      startTime: new Date(),
      currentInnings: 1,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
    },
  })

  console.log('Created isolated realtime test match:', match.id)
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await disconnectDatabase()
  })
