-- AlterEnum
ALTER TYPE "OdometerSource" ADD VALUE 'MAXIVICE' AFTER 'HINO';

-- CreateEnum
CREATE TYPE "AtmsSyncStatus" AS ENUM ('OK', 'PARTIAL', 'FAILED');

-- CreateTable
CREATE TABLE "atms_sync_runs" (
    "id" UUID NOT NULL,
    "status" "AtmsSyncStatus" NOT NULL,
    "started_by_name" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "finished_at" TIMESTAMPTZ(3) NOT NULL,
    "counts" JSONB NOT NULL,
    "issues" JSONB NOT NULL,

    CONSTRAINT "atms_sync_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "atms_sync_runs_started_at_idx" ON "atms_sync_runs"("started_at" DESC);
