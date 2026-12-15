-- CreateEnum
CREATE TYPE "InventoryCategoryType" AS ENUM ('CONSUMABLE', 'CONDITION_BASED');

-- CreateEnum
CREATE TYPE "InventoryUnit" AS ENUM ('LITER', 'KG', 'PCS', 'BOTTLE', 'SET');

-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('RECEIPT', 'ISSUE', 'ADJUSTMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "ServiceTarget" AS ENUM ('TRACTOR_HEAD', 'CHASSIS');

-- CreateTable
CREATE TABLE "inventory_categories" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "InventoryCategoryType" NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "inventory_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "suppliers" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "contact_name" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_items" (
    "id" UUID NOT NULL,
    "item_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category_id" UUID NOT NULL,
    "brand" TEXT,
    "part_number" TEXT,
    "alternate_part_numbers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "specification" TEXT,
    "unit" "InventoryUnit" NOT NULL,
    "pack_name" TEXT,
    "pack_size" DECIMAL(12,3),
    "minimum_stock" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "stock_quantity" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "average_cost" DECIMAL(18,4),
    "storage_location" TEXT,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "inventory_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_item_prices" (
    "id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "supplier_id" UUID,
    "list_price" DECIMAL(18,2) NOT NULL,
    "discount_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tax_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "valid_from" DATE NOT NULL,
    "source_note" TEXT,
    "created_by_user_id" UUID,
    "created_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_item_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_stock_movements" (
    "id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "type" "StockMovementType" NOT NULL,
    "movement_date" DATE NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "balance_after" DECIMAL(12,3) NOT NULL,
    "unit_cost" DECIMAL(18,4),
    "supplier_id" UUID,
    "vehicle_id" UUID,
    "chassis_id" UUID,
    "unit_code_snapshot" TEXT,
    "plate_number_snapshot" TEXT,
    "odometer_km" INTEGER,
    "reversal_of_id" UUID,
    "reference_type" TEXT,
    "reference_id" UUID,
    "document_number" TEXT,
    "notes" TEXT,
    "actor_user_id" UUID,
    "actor_name" TEXT,
    "actor_role" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_plans" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "target" "ServiceTarget" NOT NULL,
    "vehicle_model" TEXT,
    "item_id" UUID NOT NULL,
    "standard_quantity" DECIMAL(12,3) NOT NULL,
    "interval_km" INTEGER,
    "interval_months" INTEGER,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "service_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_records" (
    "id" UUID NOT NULL,
    "service_plan_id" UUID NOT NULL,
    "vehicle_id" UUID,
    "chassis_id" UUID,
    "done_date" DATE NOT NULL,
    "odometer_km" INTEGER,
    "stock_movement_id" UUID,
    "notes" TEXT,
    "voided_at" TIMESTAMPTZ(3),
    "created_by_user_id" UUID,
    "created_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inventory_categories_code_key" ON "inventory_categories"("code");

-- CreateIndex
CREATE INDEX "inventory_items_category_id_idx" ON "inventory_items"("category_id");

-- CreateIndex
CREATE INDEX "inventory_item_prices_item_id_valid_from_idx" ON "inventory_item_prices"("item_id", "valid_from" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "inventory_stock_movements_reversal_of_id_key" ON "inventory_stock_movements"("reversal_of_id");

-- CreateIndex
CREATE INDEX "inventory_stock_movements_item_id_created_at_idx" ON "inventory_stock_movements"("item_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "inventory_stock_movements_vehicle_id_movement_date_idx" ON "inventory_stock_movements"("vehicle_id", "movement_date" DESC);

-- CreateIndex
CREATE INDEX "inventory_stock_movements_chassis_id_movement_date_idx" ON "inventory_stock_movements"("chassis_id", "movement_date" DESC);

-- CreateIndex
CREATE INDEX "inventory_stock_movements_movement_date_idx" ON "inventory_stock_movements"("movement_date");

-- CreateIndex
CREATE INDEX "inventory_stock_movements_reference_type_reference_id_idx" ON "inventory_stock_movements"("reference_type", "reference_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_plans_code_key" ON "service_plans"("code");

-- CreateIndex
CREATE INDEX "service_plans_item_id_idx" ON "service_plans"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_records_stock_movement_id_key" ON "service_records"("stock_movement_id");

-- CreateIndex
CREATE INDEX "service_records_vehicle_id_service_plan_id_done_date_idx" ON "service_records"("vehicle_id", "service_plan_id", "done_date" DESC);

-- CreateIndex
CREATE INDEX "service_records_chassis_id_service_plan_id_done_date_idx" ON "service_records"("chassis_id", "service_plan_id", "done_date" DESC);

-- AddForeignKey
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "inventory_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_item_prices" ADD CONSTRAINT "inventory_item_prices_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_item_prices" ADD CONSTRAINT "inventory_item_prices_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_stock_movements" ADD CONSTRAINT "inventory_stock_movements_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_stock_movements" ADD CONSTRAINT "inventory_stock_movements_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_stock_movements" ADD CONSTRAINT "inventory_stock_movements_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_stock_movements" ADD CONSTRAINT "inventory_stock_movements_chassis_id_fkey" FOREIGN KEY ("chassis_id") REFERENCES "chassis"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_stock_movements" ADD CONSTRAINT "inventory_stock_movements_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "inventory_stock_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_plans" ADD CONSTRAINT "service_plans_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_records" ADD CONSTRAINT "service_records_service_plan_id_fkey" FOREIGN KEY ("service_plan_id") REFERENCES "service_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_records" ADD CONSTRAINT "service_records_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_records" ADD CONSTRAINT "service_records_chassis_id_fkey" FOREIGN KEY ("chassis_id") REFERENCES "chassis"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_records" ADD CONSTRAINT "service_records_stock_movement_id_fkey" FOREIGN KEY ("stock_movement_id") REFERENCES "inventory_stock_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================
-- Rules Prisma cannot express
-- ============================================================

-- Unique among non-deleted rows
CREATE UNIQUE INDEX "suppliers_name_active_key" ON "suppliers"(lower("name")) WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "inventory_items_item_code_active_key" ON "inventory_items"("item_code") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "inventory_items_part_number_active_key" ON "inventory_items"("part_number") WHERE "deleted_at" IS NULL AND "part_number" IS NOT NULL;

-- Stock can never go negative; a pack needs both name and size
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_stock_check" CHECK ("stock_quantity" >= 0 AND "minimum_stock" >= 0 AND ("average_cost" IS NULL OR "average_cost" >= 0));
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_pack_check" CHECK (("pack_name" IS NULL) = ("pack_size" IS NULL) AND ("pack_size" IS NULL OR "pack_size" > 0));

ALTER TABLE "inventory_item_prices" ADD CONSTRAINT "inventory_item_prices_range_check" CHECK (
  "list_price" >= 0 AND "discount_amount" >= 0 AND "discount_amount" <= "list_price"
  AND "discount_percent" BETWEEN 0 AND 100 AND "tax_percent" BETWEEN 0 AND 100
);

ALTER TABLE "inventory_stock_movements" ADD CONSTRAINT "inventory_stock_movements_quantity_check" CHECK (
  "balance_after" >= 0 AND "quantity" <> 0
  AND ("type" <> 'RECEIPT' OR "quantity" > 0)
  AND ("type" <> 'ISSUE' OR "quantity" < 0)
);
-- Strict requisition: stock only leaves the warehouse for exactly one truck or one chassis
ALTER TABLE "inventory_stock_movements" ADD CONSTRAINT "inventory_stock_movements_issue_target_check" CHECK (
  "type" <> 'ISSUE' OR num_nonnulls("vehicle_id", "chassis_id") = 1
);
ALTER TABLE "inventory_stock_movements" ADD CONSTRAINT "inventory_stock_movements_reversal_check" CHECK (
  ("type" = 'REVERSAL') = ("reversal_of_id" IS NOT NULL)
);

ALTER TABLE "service_plans" ADD CONSTRAINT "service_plans_interval_check" CHECK (
  num_nonnulls("interval_km", "interval_months") >= 1
  AND ("interval_km" IS NULL OR "interval_km" > 0)
  AND ("interval_months" IS NULL OR "interval_months" > 0)
  AND "standard_quantity" > 0
);
ALTER TABLE "service_records" ADD CONSTRAINT "service_records_target_check" CHECK (
  num_nonnulls("vehicle_id", "chassis_id") = 1
  AND ("odometer_km" IS NULL OR "odometer_km" >= 0)
);
