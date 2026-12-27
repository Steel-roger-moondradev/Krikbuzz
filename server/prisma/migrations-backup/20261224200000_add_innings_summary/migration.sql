
-- CreateEnum
CREATE TYPE "SummaryStatus" AS ENUM (
    'PENDING',
    'PROCESSING',
    'COMPLETED',
    'FAILED'
);

-- CreateTable
CREATE TABLE "InningsSummary" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "innings" INTEGER NOT NULL,
    "highlights" JSONB NOT NULL DEFAULT '[]',
    "status" "SummaryStatus" NOT NULL DEFAULT 'PENDING',
    "model" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InningsSummary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InningsSummary_matchId_innings_key"
ON "InningsSummary"("matchId", "innings");

-- CreateIndex
CREATE INDEX "InningsSummary_status_availableAt_idx"
ON "InningsSummary"("status", "availableAt");

-- AddForeignKey
ALTER TABLE "InningsSummary"
ADD CONSTRAINT "InningsSummary_matchId_fkey"
FOREIGN KEY ("matchId")
REFERENCES "Match"("id")
ON DELETE CASCADE
ON UPDATE CASCADE;
