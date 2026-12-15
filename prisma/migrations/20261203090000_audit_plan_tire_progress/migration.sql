-- Audit page redesign 2026-12-03: plan date per monthly audit + tire progress counters.
ALTER TABLE "monthly_audits"
  ADD COLUMN "planned_date" DATE,
  ADD COLUMN "planned_by_user_id" UUID,
  ADD COLUMN "planned_at" TIMESTAMPTZ(3),
  ADD COLUMN "tire_inspected_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "tire_target_count" INTEGER;

-- Backfill, part 1: audits whose tire part is already complete -> inspected = target = distinct tires inspected.
UPDATE "monthly_audits" ma
SET "tire_inspected_count" = sub.cnt,
    "tire_target_count" = sub.cnt
FROM (
  SELECT "monthly_audit_id" AS id, COUNT(DISTINCT "tire_id")::int AS cnt
  FROM "tire_inspections"
  WHERE "monthly_audit_id" IS NOT NULL
  GROUP BY "monthly_audit_id"
) sub
WHERE ma."id" = sub.id
  AND ma."tire_inspection_completed_at" IS NOT NULL;

-- Backfill, part 2: open audits with inspections -> progress against the truck's current rig
-- (head tires except spare S1, plus tires on the chassis it currently tows).
WITH rig AS (
  SELECT ma."id" AS audit_id, t."id" AS tire_id
  FROM "monthly_audits" ma
  JOIN "vehicles" v ON v."id" = ma."vehicle_id"
  JOIN "tires" t ON t."deleted_at" IS NULL AND (
    (t."location_type" = 'MOUNTED_HEAD' AND t."current_vehicle_id" = v."id"
      AND (t."current_position" IS NULL OR t."current_position" <> 'S1'))
    OR (t."location_type" = 'MOUNTED_CHASSIS' AND v."current_chassis_id" IS NOT NULL
      AND t."current_chassis_id" = v."current_chassis_id")
  )
  WHERE ma."tire_inspection_completed_at" IS NULL
    AND EXISTS (SELECT 1 FROM "tire_inspections" ti WHERE ti."monthly_audit_id" = ma."id")
),
progress AS (
  SELECT rig.audit_id,
         COUNT(*)::int AS target,
         COUNT(DISTINCT ti."tire_id")::int AS inspected
  FROM rig
  LEFT JOIN "tire_inspections" ti
    ON ti."monthly_audit_id" = rig.audit_id AND ti."tire_id" = rig.tire_id
  GROUP BY rig.audit_id
)
UPDATE "monthly_audits" ma
SET "tire_inspected_count" = progress.inspected,
    "tire_target_count" = progress.target
FROM progress
WHERE ma."id" = progress.audit_id;
