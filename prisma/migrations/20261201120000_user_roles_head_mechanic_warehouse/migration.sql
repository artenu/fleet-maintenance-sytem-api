-- Roles decided 2026-12-01: Kepala Mekanik replaces Kepala Pool + Mekanik; new Admin Gudang.
-- Existing users: POOL_HEAD and MECHANIC become HEAD_MECHANIC.
ALTER TYPE "UserRole" RENAME TO "UserRole_old";
CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'HEAD_MECHANIC', 'SURVEYOR', 'WAREHOUSE_ADMIN', 'FINANCE', 'VIEWER');

ALTER TABLE "users" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "users" ALTER COLUMN "role" TYPE "UserRole" USING (
  CASE "role"::text
    WHEN 'POOL_HEAD' THEN 'HEAD_MECHANIC'
    WHEN 'MECHANIC' THEN 'HEAD_MECHANIC'
    ELSE "role"::text
  END
)::"UserRole";
ALTER TABLE "users" ALTER COLUMN "role" SET DEFAULT 'VIEWER';

DROP TYPE "UserRole_old";
