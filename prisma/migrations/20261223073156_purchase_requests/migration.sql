-- CreateEnum
CREATE TYPE "PurchaseRequestStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'PARTIALLY_ORDERED', 'ORDERED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "purchase_requests" (
    "id" UUID NOT NULL,
    "request_number" TEXT NOT NULL,
    "status" "PurchaseRequestStatus" NOT NULL DEFAULT 'DRAFT',
    "needed_date" DATE NOT NULL,
    "notes" TEXT,
    "created_by_user_id" UUID,
    "created_by_name" TEXT,
    "created_by_role" "UserRole",
    "submitted_at" TIMESTAMPTZ(3),
    "decided_at" TIMESTAMPTZ(3),
    "decided_by_user_id" UUID,
    "decided_by_name" TEXT,
    "decided_by_role" "UserRole",
    "status_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "purchase_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_request_items" (
    "id" UUID NOT NULL,
    "purchase_request_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "notes" TEXT,
    "purchase_order_item_id" UUID,

    CONSTRAINT "purchase_request_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_request_item_tires" (
    "id" UUID NOT NULL,
    "purchase_request_item_id" UUID NOT NULL,
    "tire_id" UUID NOT NULL,

    CONSTRAINT "purchase_request_item_tires_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "purchase_requests_request_number_key" ON "purchase_requests"("request_number");

-- CreateIndex
CREATE INDEX "purchase_requests_status_needed_date_idx" ON "purchase_requests"("status", "needed_date");

-- CreateIndex
CREATE INDEX "purchase_request_items_purchase_order_item_id_idx" ON "purchase_request_items"("purchase_order_item_id");

-- CreateIndex
CREATE INDEX "purchase_request_items_item_id_idx" ON "purchase_request_items"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_request_items_purchase_request_id_item_id_key" ON "purchase_request_items"("purchase_request_id", "item_id");

-- CreateIndex
CREATE INDEX "purchase_request_item_tires_tire_id_idx" ON "purchase_request_item_tires"("tire_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_request_item_tires_purchase_request_item_id_tire_i_key" ON "purchase_request_item_tires"("purchase_request_item_id", "tire_id");

-- AddForeignKey
ALTER TABLE "purchase_request_items" ADD CONSTRAINT "purchase_request_items_purchase_request_id_fkey" FOREIGN KEY ("purchase_request_id") REFERENCES "purchase_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_request_items" ADD CONSTRAINT "purchase_request_items_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_request_items" ADD CONSTRAINT "purchase_request_items_purchase_order_item_id_fkey" FOREIGN KEY ("purchase_order_item_id") REFERENCES "purchase_order_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_request_item_tires" ADD CONSTRAINT "purchase_request_item_tires_purchase_request_item_id_fkey" FOREIGN KEY ("purchase_request_item_id") REFERENCES "purchase_request_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_request_item_tires" ADD CONSTRAINT "purchase_request_item_tires_tire_id_fkey" FOREIGN KEY ("tire_id") REFERENCES "tires"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
