/*
  Warnings:

  - The `entity_type` column on the `attachments` table would be dropped and recreated. This will lead to data loss if there is data in the column.
  - Added the required column `checksum_sha256` to the `attachments` table without a default value. This is not possible if the table is not empty.
  - Changed the type of `category` on the `attachments` table. No cast exists, the column would be dropped and recreated, which cannot be done if there is data, since the column is required.

*/
-- CreateEnum
CREATE TYPE "AttachmentCategory" AS ENUM ('TIRE_PHOTO', 'TIRE_INSPECTION_PHOTO', 'TIRE_OVERRIDE_PHOTO', 'BAP_DRIVER_PHOTO', 'BAP_DOCUMENT');

-- CreateEnum
CREATE TYPE "AttachmentEntityType" AS ENUM ('TIRE', 'TIRE_INSPECTION', 'TIRE_EVENT', 'VEHICLE_INSPECTION');

-- AlterTable
ALTER TABLE "attachments" ADD COLUMN     "checksum_sha256" TEXT NOT NULL,
ADD COLUMN     "linked_at" TIMESTAMPTZ(3),
DROP COLUMN "entity_type",
ADD COLUMN     "entity_type" "AttachmentEntityType",
ALTER COLUMN "entity_id" DROP NOT NULL,
DROP COLUMN "category",
ADD COLUMN     "category" "AttachmentCategory" NOT NULL;

-- CreateIndex
CREATE INDEX "attachments_entity_type_entity_id_idx" ON "attachments"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "attachments_uploaded_by_user_id_created_at_idx" ON "attachments"("uploaded_by_user_id", "created_at");

-- Staged upload (all null) or linked to exactly one entity (all set)
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_link_consistency_check" CHECK (
  ("entity_type" IS NULL AND "entity_id" IS NULL AND "linked_at" IS NULL)
  OR ("entity_type" IS NOT NULL AND "entity_id" IS NOT NULL AND "linked_at" IS NOT NULL)
);
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_size_check" CHECK ("size_bytes" > 0);
