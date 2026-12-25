import { prisma } from './server/src/config/prisma.ts'

async function main() {
  const leaderboard = await prisma.prediction.groupBy({
    by: ['userId'],
    where: { matchId: 'demo' },
    _sum: { points: true },
    orderBy: { _sum: { points: 'desc' } },
  })

  console.log(JSON.stringify(leaderboard, null, 2))
}

main()
  .catch(console.error)
  .finally(async () => prisma.$disconnect())
