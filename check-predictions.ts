import { prisma } from './server/src/config/prisma.ts'

async function main() {
  const predictions = await prisma.prediction.findMany({
    where: {
      matchId: 'demo',
      overNumber: 20,
    },
  })

  console.log(JSON.stringify(predictions, null, 2))
}

main()
  .catch(console.error)
  .finally(async () => {
    await prisma.$disconnect()
  })
