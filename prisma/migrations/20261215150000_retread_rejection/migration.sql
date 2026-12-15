-- Vulkanisir: ban yang ditolak vendor kembali sebagai AFKIR dan tidak ditagih
ALTER TABLE "purchase_order_items" ADD COLUMN "rejected_quantity" DECIMAL(12,3) NOT NULL DEFAULT 0;
ALTER TABLE "purchase_order_item_tires" ADD COLUMN "reject_reason" TEXT;

-- A line is settled when received + rejected reaches the ordered quantity
ALTER TABLE "purchase_order_items" DROP CONSTRAINT "purchase_order_items_quantity_check";
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_quantity_check" CHECK (
  "quantity" > 0 AND "received_quantity" >= 0 AND "rejected_quantity" >= 0
  AND "received_quantity" + "rejected_quantity" <= "quantity"
);
-- 0 = every tire on this receipt line was refused by the vendor
ALTER TABLE "goods_receipt_items" DROP CONSTRAINT "goods_receipt_items_quantity_check";
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_quantity_check" CHECK ("quantity" >= 0);
