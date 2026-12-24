import { prisma } from '../src/config/prisma.js'

async function main() {
  const ball = await prisma.ball.findUnique({
    where: {
      matchId_seq: {
        matchId: 'day3-realtime-test',
        seq: 1,
      },
    },
    include: {
      commentary: true,
    },
  })

  if (!ball) {
    throw new Error('Test ball not found.')
  }

  if (ball.commentary) {
    console.log('Commentary already exists:', {
      id: ball.commentary.id,
      status: ball.commentary.status,
    })
    return
  }

  const commentary = await prisma.commentary.create({
    data: {
      matchId: ball.matchId,
      ballId: ball.id,
      content: 'Generating match commentary...',
      status: 'PENDING',
    },
  })

  console.log('Commentary job created:', {
    id: commentary.id,
    status: commentary.status,
    ballId: commentary.ballId,
  })
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
