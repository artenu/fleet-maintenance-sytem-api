-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'FINANCE', 'POOL_HEAD', 'SURVEYOR', 'MECHANIC', 'VIEWER');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "VehicleStatus" AS ENUM ('ACTIVE', 'ON_DUTY', 'MAINTENANCE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "ContainerSize" AS ENUM ('FT_20', 'FT_40', 'COMBO');

-- CreateEnum
CREATE TYPE "AxleConfig" AS ENUM ('TWO_AXLE', 'THREE_AXLE');

-- CreateEnum
CREATE TYPE "OdometerSource" AS ENUM ('HINO', 'MANUAL', 'INSPECTION');

-- CreateEnum
CREATE TYPE "BrandTier" AS ENUM ('TIER_1', 'TIER_2', 'TIER_3');

-- CreateEnum
CREATE TYPE "RetreadStatus" AS ENUM ('R0', 'R1', 'R2', 'R3', 'AFKIR');

-- CreateEnum
CREATE TYPE "WheelPosition" AS ENUM ('H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'S1', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'C11', 'C12');

-- CreateEnum
CREATE TYPE "TireLocationType" AS ENUM ('MOUNTED_HEAD', 'MOUNTED_CHASSIS', 'WAREHOUSE', 'RETREAD', 'DISPOSED');

-- CreateEnum
CREATE TYPE "TireDisposition" AS ENUM ('SCRAPPED', 'SOLD');

-- CreateEnum
CREATE TYPE "TireEventType" AS ENUM ('PURCHASED', 'RECEIVED_TO_WAREHOUSE', 'INSTALLED', 'REMOVED', 'ROTATED', 'TRANSFERRED', 'SPARE_SWAP', 'INSPECTED', 'PUNCTURE_REPAIRED', 'SENT_TO_RETREAD', 'RETREADED', 'OVERRIDE_APPROVED', 'MARKED_AFKIR', 'DISPOSED_SCRAPPED', 'DISPOSED_SOLD');

-- CreateEnum
CREATE TYPE "TireHealthStatus" AS ENUM ('GOOD', 'WARNING', 'CRITICAL');

-- CreateEnum
CREATE TYPE "ActionRecommendation" AS ENUM ('KEEP', 'INFLATE', 'ROTATE', 'REPLACE_SERVICE');

-- CreateEnum
CREATE TYPE "VehicleInspectionStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED');

-- CreateEnum
CREATE TYPE "InspectionSection" AS ENUM ('TOOLS_DOCUMENTS', 'FRONT', 'RIGHT_SIDE', 'LEFT_SIDE', 'CABIN', 'LIGHTS', 'CHASSIS');

-- CreateEnum
CREATE TYPE "ItemCondition" AS ENUM ('B', 'R', 'H', 'T', 'RM', 'RB');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "nik" TEXT,
    "password_hash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'VIEWER',
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "pool_location" TEXT,
    "last_login_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "family_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "user_agent" TEXT,
    "ip_address" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_user_id" UUID,
    "actor_name" TEXT,
    "actor_role" TEXT,
    "action" TEXT NOT NULL,
    "target_type" TEXT,
    "target_id" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "ip_address" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL,
    "unit_code" TEXT NOT NULL,
    "plate_number" TEXT NOT NULL,
    "vin" TEXT,
    "brand" TEXT,
    "model" TEXT,
    "production_year" INTEGER,
    "default_driver_name" TEXT,
    "operational_status" "VehicleStatus" NOT NULL DEFAULT 'ACTIVE',
    "external_ref" TEXT,
    "current_chassis_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chassis" (
    "id" UUID NOT NULL,
    "chassis_code" TEXT NOT NULL,
    "plate_number" TEXT,
    "container_size" "ContainerSize" NOT NULL DEFAULT 'FT_20',
    "axle_config" "AxleConfig" NOT NULL DEFAULT 'TWO_AXLE',
    "kir_expiry_date" DATE,
    "operational_status" "VehicleStatus" NOT NULL DEFAULT 'ACTIVE',
    "external_ref" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "chassis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chassis_assignments" (
    "id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "chassis_id" UUID NOT NULL,
    "hooked_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hooked_by_name" TEXT,
    "dropped_at" TIMESTAMPTZ(3),
    "dropped_by_name" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chassis_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "odometer_readings" (
    "id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "reading_km" INTEGER NOT NULL,
    "source" "OdometerSource" NOT NULL,
    "read_at" TIMESTAMPTZ(3) NOT NULL,
    "raw_payload" JSONB,
    "created_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "odometer_readings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tire_brands" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "tier" "BrandTier" NOT NULL,
    "tolerance_multiplier" DECIMAL(4,2) NOT NULL,
    "standard_price" DECIMAL(18,2),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "tire_brands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tires" (
    "id" UUID NOT NULL,
    "serial_number" TEXT NOT NULL,
    "brand_id" UUID NOT NULL,
    "size" TEXT,
    "tread_pattern" TEXT,
    "production_year" INTEGER,
    "purchase_date" DATE,
    "purchase_price" DECIMAL(18,2),
    "supplier_name" TEXT,
    "warehouse_entry_date" DATE,
    "first_installed_at" DATE,
    "expiry_date" DATE,
    "retread_status" "RetreadStatus" NOT NULL DEFAULT 'R0',
    "location_type" "TireLocationType" NOT NULL DEFAULT 'WAREHOUSE',
    "current_vehicle_id" UUID,
    "current_chassis_id" UUID,
    "current_position" "WheelPosition",
    "mounted_odometer_km" INTEGER,
    "accumulated_km" INTEGER NOT NULL DEFAULT 0,
    "puncture_by_cycle" JSONB NOT NULL DEFAULT '{}',
    "total_punctures" INTEGER NOT NULL DEFAULT 0,
    "last_physical_percent" DECIMAL(5,2),
    "last_tread_depth_mm" DECIMAL(5,2),
    "last_pressure_psi" DECIMAL(6,2),
    "last_inspection_date" DATE,
    "override_extra_km" INTEGER,
    "override_reason" TEXT,
    "override_by_user_id" UUID,
    "override_at" TIMESTAMPTZ(3),
    "final_disposition" "TireDisposition",
    "disposed_at" DATE,
    "disposal_reason" TEXT,
    "sale_price" DECIMAL(18,2),
    "buyer_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "tires_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tire_events" (
    "id" UUID NOT NULL,
    "tire_id" UUID NOT NULL,
    "event_type" "TireEventType" NOT NULL,
    "event_date" DATE NOT NULL,
    "from_location_type" "TireLocationType",
    "from_vehicle_id" UUID,
    "from_chassis_id" UUID,
    "from_position" "WheelPosition",
    "to_location_type" "TireLocationType",
    "to_vehicle_id" UUID,
    "to_chassis_id" UUID,
    "to_position" "WheelPosition",
    "plate_number_snapshot" TEXT,
    "unit_code_snapshot" TEXT,
    "odometer_km" INTEGER,
    "km_delta" INTEGER,
    "physical_percent" DECIMAL(5,2),
    "retread_status_before" "RetreadStatus",
    "retread_status_after" "RetreadStatus",
    "retread_cycle" "RetreadStatus",
    "amount" DECIMAL(18,2),
    "reference_type" TEXT,
    "reference_id" UUID,
    "notes" TEXT,
    "actor_user_id" UUID,
    "actor_name" TEXT,
    "actor_role" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tire_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tire_inspections" (
    "id" UUID NOT NULL,
    "tire_id" UUID NOT NULL,
    "monthly_audit_id" UUID,
    "vehicle_id" UUID,
    "chassis_id" UUID,
    "position" "WheelPosition",
    "inspection_date" DATE NOT NULL,
    "odometer_km" INTEGER,
    "physical_percent" DECIMAL(5,2) NOT NULL,
    "tread_depth_mm" DECIMAL(5,2),
    "pressure_psi" DECIMAL(6,2),
    "retread_status_observed" "RetreadStatus",
    "visual_damages" JSONB NOT NULL DEFAULT '[]',
    "puncture_by_cycle" JSONB NOT NULL DEFAULT '{}',
    "health_status" "TireHealthStatus",
    "rule_violations" JSONB NOT NULL DEFAULT '[]',
    "rule_warnings" JSONB NOT NULL DEFAULT '[]',
    "action_recommendation" "ActionRecommendation",
    "notes" TEXT,
    "inspector_user_id" UUID,
    "inspector_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tire_inspections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monthly_audits" (
    "id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "period_month" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "rescheduled_to" DATE,
    "reschedule_reason" TEXT,
    "rescheduled_by_user_id" UUID,
    "reschedule_count" INTEGER NOT NULL DEFAULT 0,
    "tire_inspection_completed_at" TIMESTAMPTZ(3),
    "vehicle_inspection_completed_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "surveyor_user_id" UUID,
    "surveyor_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "monthly_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_inspections" (
    "id" UUID NOT NULL,
    "inspection_number" TEXT NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "chassis_id" UUID,
    "monthly_audit_id" UUID,
    "inspected_at" TIMESTAMPTZ(3) NOT NULL,
    "odometer_km" INTEGER,
    "location_name" TEXT,
    "driver_name" TEXT,
    "mechanic_name" TEXT,
    "verifier_user_id" UUID,
    "verifier_name" TEXT,
    "battery_checks" JSONB NOT NULL DEFAULT '{}',
    "overall_notes" TEXT,
    "is_fit_for_dispatch" BOOLEAN,
    "total_defects" INTEGER NOT NULL DEFAULT 0,
    "status" "VehicleInspectionStatus" NOT NULL DEFAULT 'DRAFT',
    "submitted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "vehicle_inspections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_inspection_items" (
    "id" UUID NOT NULL,
    "vehicle_inspection_id" UUID NOT NULL,
    "section" "InspectionSection" NOT NULL,
    "item_code" TEXT NOT NULL,
    "item_label" TEXT NOT NULL,
    "condition" "ItemCondition" NOT NULL,
    "document_expiry_date" DATE,
    "notes" TEXT,

    CONSTRAINT "vehicle_inspection_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_sequences" (
    "key" TEXT NOT NULL,
    "last_value" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "document_sequences_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "attachments" (
    "id" UUID NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "stored_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_by_user_id" UUID,
    "uploaded_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "users_role_idx" ON "users"("role");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_user_id_idx" ON "refresh_tokens"("user_id");

-- CreateIndex
CREATE INDEX "refresh_tokens_family_id_idx" ON "refresh_tokens"("family_id");

-- CreateIndex
CREATE INDEX "audit_logs_target_type_target_id_idx" ON "audit_logs"("target_type", "target_id");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");

-- CreateIndex
CREATE INDEX "chassis_assignments_vehicle_id_hooked_at_idx" ON "chassis_assignments"("vehicle_id", "hooked_at" DESC);

-- CreateIndex
CREATE INDEX "chassis_assignments_chassis_id_hooked_at_idx" ON "chassis_assignments"("chassis_id", "hooked_at" DESC);

-- CreateIndex
CREATE INDEX "odometer_readings_vehicle_id_read_at_idx" ON "odometer_readings"("vehicle_id", "read_at" DESC);

-- CreateIndex
CREATE INDEX "tires_location_type_idx" ON "tires"("location_type");

-- CreateIndex
CREATE INDEX "tires_current_vehicle_id_idx" ON "tires"("current_vehicle_id");

-- CreateIndex
CREATE INDEX "tires_current_chassis_id_idx" ON "tires"("current_chassis_id");

-- CreateIndex
CREATE INDEX "tire_events_tire_id_event_date_idx" ON "tire_events"("tire_id", "event_date");

-- CreateIndex
CREATE INDEX "tire_events_event_type_idx" ON "tire_events"("event_type");

-- CreateIndex
CREATE INDEX "tire_inspections_tire_id_inspection_date_idx" ON "tire_inspections"("tire_id", "inspection_date" DESC);

-- CreateIndex
CREATE INDEX "tire_inspections_monthly_audit_id_idx" ON "tire_inspections"("monthly_audit_id");

-- CreateIndex
CREATE INDEX "monthly_audits_period_month_idx" ON "monthly_audits"("period_month");

-- CreateIndex
CREATE UNIQUE INDEX "monthly_audits_vehicle_id_period_month_key" ON "monthly_audits"("vehicle_id", "period_month");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_inspections_inspection_number_key" ON "vehicle_inspections"("inspection_number");

-- CreateIndex
CREATE INDEX "vehicle_inspections_vehicle_id_inspected_at_idx" ON "vehicle_inspections"("vehicle_id", "inspected_at" DESC);

-- CreateIndex
CREATE INDEX "vehicle_inspections_monthly_audit_id_idx" ON "vehicle_inspections"("monthly_audit_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_inspection_items_vehicle_inspection_id_item_code_key" ON "vehicle_inspection_items"("vehicle_inspection_id", "item_code");

-- CreateIndex
CREATE UNIQUE INDEX "attachments_stored_name_key" ON "attachments"("stored_name");

-- CreateIndex
CREATE INDEX "attachments_entity_type_entity_id_idx" ON "attachments"("entity_type", "entity_id");

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_current_chassis_id_fkey" FOREIGN KEY ("current_chassis_id") REFERENCES "chassis"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chassis_assignments" ADD CONSTRAINT "chassis_assignments_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chassis_assignments" ADD CONSTRAINT "chassis_assignments_chassis_id_fkey" FOREIGN KEY ("chassis_id") REFERENCES "chassis"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "odometer_readings" ADD CONSTRAINT "odometer_readings_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tires" ADD CONSTRAINT "tires_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "tire_brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tires" ADD CONSTRAINT "tires_current_vehicle_id_fkey" FOREIGN KEY ("current_vehicle_id") REFERENCES "vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tires" ADD CONSTRAINT "tires_current_chassis_id_fkey" FOREIGN KEY ("current_chassis_id") REFERENCES "chassis"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tire_events" ADD CONSTRAINT "tire_events_tire_id_fkey" FOREIGN KEY ("tire_id") REFERENCES "tires"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tire_inspections" ADD CONSTRAINT "tire_inspections_tire_id_fkey" FOREIGN KEY ("tire_id") REFERENCES "tires"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tire_inspections" ADD CONSTRAINT "tire_inspections_monthly_audit_id_fkey" FOREIGN KEY ("monthly_audit_id") REFERENCES "monthly_audits"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tire_inspections" ADD CONSTRAINT "tire_inspections_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_audits" ADD CONSTRAINT "monthly_audits_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_inspections" ADD CONSTRAINT "vehicle_inspections_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_inspections" ADD CONSTRAINT "vehicle_inspections_chassis_id_fkey" FOREIGN KEY ("chassis_id") REFERENCES "chassis"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_inspections" ADD CONSTRAINT "vehicle_inspections_monthly_audit_id_fkey" FOREIGN KEY ("monthly_audit_id") REFERENCES "monthly_audits"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_inspection_items" ADD CONSTRAINT "vehicle_inspection_items_vehicle_inspection_id_fkey" FOREIGN KEY ("vehicle_inspection_id") REFERENCES "vehicle_inspections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ============================================================
-- Custom constraints (not expressible in Prisma schema)
-- ============================================================

-- Soft delete: uniqueness only among non-deleted rows
CREATE UNIQUE INDEX "users_email_active_key" ON "users"(lower("email")) WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "vehicles_unit_code_active_key" ON "vehicles"("unit_code") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "vehicles_plate_number_active_key" ON "vehicles"("plate_number") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "chassis_chassis_code_active_key" ON "chassis"("chassis_code") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "tire_brands_name_active_key" ON "tire_brands"(lower("name")) WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "tires_serial_number_active_key" ON "tires"("serial_number") WHERE "deleted_at" IS NULL;

-- Drop & Hook: at most one open assignment per head and per chassis
CREATE UNIQUE INDEX "chassis_assignments_open_vehicle_key" ON "chassis_assignments"("vehicle_id") WHERE "dropped_at" IS NULL;
CREATE UNIQUE INDEX "chassis_assignments_open_chassis_key" ON "chassis_assignments"("chassis_id") WHERE "dropped_at" IS NULL;

-- One tire per wheel slot
CREATE UNIQUE INDEX "tires_head_slot_key" ON "tires"("current_vehicle_id", "current_position")
  WHERE "location_type" = 'MOUNTED_HEAD' AND "deleted_at" IS NULL;
CREATE UNIQUE INDEX "tires_chassis_slot_key" ON "tires"("current_chassis_id", "current_position")
  WHERE "location_type" = 'MOUNTED_CHASSIS' AND "deleted_at" IS NULL;

-- Tire location consistency: head tires on H1-H6/S1, chassis tires on C1-C12, others unmounted
ALTER TABLE "tires" ADD CONSTRAINT "tires_location_consistency_check" CHECK (
  ("location_type" = 'MOUNTED_HEAD'
     AND "current_vehicle_id" IS NOT NULL AND "current_chassis_id" IS NULL
     AND "current_position" IN ('H1','H2','H3','H4','H5','H6','S1'))
  OR ("location_type" = 'MOUNTED_CHASSIS'
     AND "current_chassis_id" IS NOT NULL AND "current_vehicle_id" IS NULL
     AND "current_position" IN ('C1','C2','C3','C4','C5','C6','C7','C8','C9','C10','C11','C12'))
  OR ("location_type" IN ('WAREHOUSE','RETREAD','DISPOSED')
     AND "current_vehicle_id" IS NULL AND "current_chassis_id" IS NULL AND "current_position" IS NULL)
);

-- Final disposition only for AFKIR tires that left the fleet
ALTER TABLE "tires" ADD CONSTRAINT "tires_disposition_check" CHECK (
  "final_disposition" IS NULL
  OR ("retread_status" = 'AFKIR' AND "location_type" = 'DISPOSED' AND "disposed_at" IS NOT NULL)
);
ALTER TABLE "tires" ADD CONSTRAINT "tires_sale_check" CHECK (
  "final_disposition" = 'SOLD' OR ("sale_price" IS NULL AND "buyer_name" IS NULL)
);

-- Value ranges
ALTER TABLE "tires" ADD CONSTRAINT "tires_physical_percent_range" CHECK ("last_physical_percent" IS NULL OR "last_physical_percent" BETWEEN 0 AND 100);
ALTER TABLE "tire_inspections" ADD CONSTRAINT "tire_inspections_physical_percent_range" CHECK ("physical_percent" BETWEEN 0 AND 100);
ALTER TABLE "tires" ADD CONSTRAINT "tires_accumulated_km_nonneg" CHECK ("accumulated_km" >= 0 AND "total_punctures" >= 0);
ALTER TABLE "odometer_readings" ADD CONSTRAINT "odometer_readings_km_nonneg" CHECK ("reading_km" >= 0);
ALTER TABLE "monthly_audits" ADD CONSTRAINT "monthly_audits_period_first_day" CHECK (extract(day from "period_month") = 1);
