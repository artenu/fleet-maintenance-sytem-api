-- Divisions decided 2026-12-15: every division has a head and staff.
-- Surveyor is part of the mechanic division: existing SURVEYOR users become MECHANIC.
ALTER TYPE "UserRole" RENAME VALUE 'SURVEYOR' TO 'MECHANIC';
ALTER TYPE "UserRole" ADD VALUE 'FINANCE_HEAD';
ALTER TYPE "UserRole" ADD VALUE 'WAREHOUSE_HEAD';

-- Last activity per user & the activity log filtered by person
CREATE INDEX "audit_logs_actor_user_id_created_at_idx" ON "audit_logs"("actor_user_id", "created_at");
