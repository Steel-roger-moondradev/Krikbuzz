-- AlterEnum
ALTER TYPE "CommentaryStatus" ADD VALUE 'PROCESSING';

-- DropIndex
DROP INDEX "Commentary_status_createdAt_idx";

-- AlterTable
ALTER TABLE "Commentary" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "lockedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Commentary_status_availableAt_idx" ON "Commentary"("status", "availableAt");
