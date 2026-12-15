-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "approved_at" TIMESTAMPTZ(3),
ADD COLUMN     "approved_by_name" TEXT,
ADD COLUMN     "approved_by_role" "UserRole",
ADD COLUMN     "approved_by_user_id" UUID,
ADD COLUMN     "created_by_role" "UserRole";

-- Backfill: creator role from the user row; approver from decided_* while the PO is still in an approved state
-- (later cancel / close overwrite decided_*, so those rows are left without an approver).
UPDATE "purchase_orders" po
SET "created_by_role" = u."role"
FROM "users" u
WHERE po."created_by_user_id" = u."id" AND po."created_by_role" IS NULL;

UPDATE "purchase_orders" po
SET "approved_at" = po."decided_at",
    "approved_by_user_id" = po."decided_by_user_id",
    "approved_by_name" = po."decided_by_name",
    "approved_by_role" = u."role"
FROM "users" u
WHERE po."decided_by_user_id" = u."id"
  AND po."status" IN ('APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED')
  AND po."approved_at" IS NULL;
