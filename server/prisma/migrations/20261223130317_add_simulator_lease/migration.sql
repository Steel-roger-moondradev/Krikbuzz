-- AlterTable
ALTER TABLE "Match" ADD COLUMN     "simulatorLeaseExpiresAt" TIMESTAMP(3),
ADD COLUMN     "simulatorLeaseId" TEXT;

-- CreateIndex
CREATE INDEX "Match_simulatorLeaseExpiresAt_idx" ON "Match"("simulatorLeaseExpiresAt");
