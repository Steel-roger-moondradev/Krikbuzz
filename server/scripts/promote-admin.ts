import { disconnectDatabase, prisma } from '../src/config/prisma.js'

async function main() {
  const email = process.argv[2]?.trim().toLowerCase()
  if (!email) throw new Error('Usage: npm run admin:promote -- user@example.com')
  const user = await prisma.user.update({
    where: { email },
    data: { role: 'ADMIN' },
    select: { id: true, name: true, email: true, role: true },
  })
  console.log(`Admin role granted to ${user.name} (${user.email}). Log out and log in again to refresh the session.`)
}

main()
  .catch((error) => { console.error('Unable to promote user:', error); process.exitCode = 1 })
  .finally(async () => { await disconnectDatabase() })
