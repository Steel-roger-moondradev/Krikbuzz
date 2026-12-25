import { prisma } from './src/config/prisma.js'

async function main() {
  const result = await prisma.$queryRaw<Array<{ transaction_isolation: string }>>`
    SHOW transaction_isolation
  `
  console.log(result)
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect())
