import { prisma } from '../src/config/prisma.js'

const jobId = 'cmy1tmh290000ccso8dg4jfkq'

async function main() {
  const result = await prisma.commentary.updateMany({
    where: {
      id: jobId,
      status: 'FAILED',
    },
    data: {
      status: 'PENDING',
      attempts: 0,
      availableAt: new Date(),
      lockedAt: null,
      lastError: null,
    },
  })

  if (result.count !== 1) {
    console.log('No retry performed. Job may not be FAILED or may not exist.')
    return
  }

  console.log('Failed commentary job requeued successfully.')
  console.log('Job ID:', jobId)
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
