-- SPK (work order): satu pekerjaan bengkel untuk satu truk atau satu sasis
CREATE TYPE "WorkOrderStatus" AS ENUM ('OPEN', 'COMPLETED', 'CANCELLED');

CREATE TABLE "work_orders" (
    "id" UUID NOT NULL,
    "work_order_number" TEXT NOT NULL,
    "status" "WorkOrderStatus" NOT NULL DEFAULT 'OPEN',
    "vehicle_id" UUID,
    "chassis_id" UUID,
    "unit_code_snapshot" TEXT NOT NULL,
    "plate_number_snapshot" TEXT,
    "previous_unit_status" "VehicleStatus" NOT NULL,
    "complaint" TEXT NOT NULL,
    "mechanic_name" TEXT,
    "work_done" TEXT,
    "odometer_km" INTEGER,
    "labor_cost" DECIMAL(18,2),
    "opened_by_user_id" UUID,
    "opened_by_name" TEXT,
    "completed_at" TIMESTAMPTZ(3),
    "completed_by_name" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_name" TEXT,
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "work_orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "work_orders_one_unit_check" CHECK (num_nonnulls("vehicle_id", "chassis_id") = 1),
    CONSTRAINT "work_orders_labor_cost_check" CHECK ("labor_cost" IS NULL OR "labor_cost" >= 0)
);

CREATE TABLE "work_order_items" (
    "id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "service_plan_id" UUID,
    "quantity" DECIMAL(12,3) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "stock_movement_id" UUID,

    CONSTRAINT "work_order_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "work_order_items_quantity_check" CHECK ("quantity" > 0)
);

CREATE UNIQUE INDEX "work_orders_work_order_number_key" ON "work_orders"("work_order_number");
CREATE INDEX "work_orders_status_created_at_idx" ON "work_orders"("status", "created_at" DESC);
CREATE INDEX "work_orders_vehicle_id_created_at_idx" ON "work_orders"("vehicle_id", "created_at" DESC);
CREATE INDEX "work_orders_chassis_id_created_at_idx" ON "work_orders"("chassis_id", "created_at" DESC);
CREATE UNIQUE INDEX "work_order_items_stock_movement_id_key" ON "work_order_items"("stock_movement_id");
CREATE INDEX "work_order_items_work_order_id_idx" ON "work_order_items"("work_order_id");
CREATE INDEX "work_order_items_item_id_idx" ON "work_order_items"("item_id");

-- Satu unit hanya boleh punya satu SPK terbuka
CREATE UNIQUE INDEX "work_orders_one_open_per_vehicle" ON "work_orders"("vehicle_id") WHERE "status" = 'OPEN';
CREATE UNIQUE INDEX "work_orders_one_open_per_chassis" ON "work_orders"("chassis_id") WHERE "status" = 'OPEN';

ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_chassis_id_fkey" FOREIGN KEY ("chassis_id") REFERENCES "chassis"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "work_order_items" ADD CONSTRAINT "work_order_items_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "work_order_items" ADD CONSTRAINT "work_order_items_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "work_order_items" ADD CONSTRAINT "work_order_items_service_plan_id_fkey" FOREIGN KEY ("service_plan_id") REFERENCES "service_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "work_order_items" ADD CONSTRAINT "work_order_items_stock_movement_id_fkey" FOREIGN KEY ("stock_movement_id") REFERENCES "inventory_stock_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
