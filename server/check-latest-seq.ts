import dotenv from "dotenv";
import { resolve } from "node:path";

dotenv.config({ path: resolve(process.cwd(), "server/.env") });

async function main() {
  const { prisma } = await import("./src/config/prisma.js");

  const result = await prisma.ball.aggregate({
    where: { matchId: "demo" },
    _max: { seq: true },
  });

  console.log("Latest demo sequence:", result._max.seq ?? 0);

  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

