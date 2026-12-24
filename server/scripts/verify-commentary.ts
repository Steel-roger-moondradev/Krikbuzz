import { prisma } from '../src/config/prisma.js'

async function main() {
  const job = await prisma.commentary.findUnique({
    where: { id: 'cmy1tmh290000ccso8dg4jfkq' },
    select: {
      id: true,
      status: true,
      content: true,
      model: true,
      attempts: true,
      lastError: true,
      ball: {
        select: {
          seq: true,
          totalRuns: true,
          striker: true,
          bowler: true,
        },
      },
    },
  })

  console.log(JSON.stringify(job, null, 2))
}

main()
  .catch(console.error)
  .finally(async () => prisma.$disconnect())
