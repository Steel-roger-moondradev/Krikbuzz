import dotenv from "dotenv";
import { resolve } from "node:path";

dotenv.config({ path: resolve(process.cwd(), "server/.env") });

async function main() {
  const { prisma } = await import("./src/config/prisma.js");

  const match = await prisma.match.findUnique({
    where: { id: "demo" },
    select: {
      id: true,
      status: true,
      currentInnings: true,
      runs: true,
      wickets: true,
      legalBalls: true,
      updatedAt: true,
    },
  });

  console.log(JSON.stringify(match, null, 2));
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
