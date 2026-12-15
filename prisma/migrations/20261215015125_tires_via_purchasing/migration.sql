-- CreateEnum
CREATE TYPE "InventoryItemKind" AS ENUM ('PART', 'TIRE', 'SERVICE');

-- AlterEnum
ALTER TYPE "AttachmentCategory" ADD VALUE 'TIRE_SALE_PROOF';

-- AlterTable
ALTER TABLE "goods_receipt_items" ALTER COLUMN "stock_movement_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "inventory_items" ADD COLUMN     "kind" "InventoryItemKind" NOT NULL DEFAULT 'PART',
ADD COLUMN     "tire_brand_id" UUID,
ADD COLUMN     "tire_size" TEXT,
ADD COLUMN     "tire_tread_pattern" TEXT;

-- AlterTable
ALTER TABLE "tires" ADD COLUMN     "goods_receipt_item_id" UUID,
ADD COLUMN     "inventory_item_id" UUID,
ADD COLUMN     "sale_request_note" TEXT,
ADD COLUMN     "sale_requested_at" TIMESTAMPTZ(3),
ADD COLUMN     "sale_requested_by_name" TEXT,
ADD COLUMN     "supplier_id" UUID;

-- CreateTable
CREATE TABLE "purchase_order_item_tires" (
    "id" UUID NOT NULL,
    "purchase_order_item_id" UUID NOT NULL,
    "tire_id" UUID NOT NULL,
    "returned_at" DATE,
    "goods_receipt_item_id" UUID,

    CONSTRAINT "purchase_order_item_tires_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "purchase_order_item_tires_tire_id_idx" ON "purchase_order_item_tires"("tire_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_item_tires_purchase_order_item_id_tire_id_key" ON "purchase_order_item_tires"("purchase_order_item_id", "tire_id");

-- CreateIndex
CREATE INDEX "inventory_items_kind_idx" ON "inventory_items"("kind");

-- CreateIndex
CREATE INDEX "tires_inventory_item_id_idx" ON "tires"("inventory_item_id");

-- AddForeignKey
ALTER TABLE "tires" ADD CONSTRAINT "tires_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tires" ADD CONSTRAINT "tires_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tires" ADD CONSTRAINT "tires_goods_receipt_item_id_fkey" FOREIGN KEY ("goods_receipt_item_id") REFERENCES "goods_receipt_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_tire_brand_id_fkey" FOREIGN KEY ("tire_brand_id") REFERENCES "tire_brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_item_tires" ADD CONSTRAINT "purchase_order_item_tires_purchase_order_item_id_fkey" FOREIGN KEY ("purchase_order_item_id") REFERENCES "purchase_order_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_item_tires" ADD CONSTRAINT "purchase_order_item_tires_tire_id_fkey" FOREIGN KEY ("tire_id") REFERENCES "tires"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_item_tires" ADD CONSTRAINT "purchase_order_item_tires_goods_receipt_item_id_fkey" FOREIGN KEY ("goods_receipt_item_id") REFERENCES "goods_receipt_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Categories for tires bought through a PO and for retread (vulkanisir) services
INSERT INTO "inventory_categories" ("id", "code", "name", "type", "sort_order", "updated_at")
VALUES
  (gen_random_uuid(), 'TIRE', 'Ban', 'CONDITION_BASED', 60, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'SERVICE', 'Jasa', 'CONDITION_BASED', 70, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- A purchased tire keeps its PO price; a tire is on at most one open retread line at a time (checked in the service)
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_tire_fields_check"
  CHECK ("kind" <> 'TIRE' OR ("tire_brand_id" IS NOT NULL AND "tire_size" IS NOT NULL));
