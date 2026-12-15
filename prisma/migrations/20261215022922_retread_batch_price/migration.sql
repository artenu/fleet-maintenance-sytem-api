-- CreateEnum
CREATE TYPE "PriceBasis" AS ENUM ('PER_UNIT', 'PER_BATCH');

-- AlterTable
ALTER TABLE "purchase_order_item_tires" ADD COLUMN     "taken_from_warehouse" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "purchase_order_items" ADD COLUMN     "price_basis" "PriceBasis" NOT NULL DEFAULT 'PER_UNIT';
