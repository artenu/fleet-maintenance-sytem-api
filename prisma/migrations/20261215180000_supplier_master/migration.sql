-- Master pemasok: jenis layanan, NPWP, dan rekening pembayaran
CREATE TYPE "SupplierCategory" AS ENUM ('TIRE', 'RETREAD', 'PART');

ALTER TABLE "suppliers" ADD COLUMN "categories" "SupplierCategory"[] NOT NULL DEFAULT ARRAY[]::"SupplierCategory"[];
ALTER TABLE "suppliers" ADD COLUMN "tax_number" TEXT;
ALTER TABLE "suppliers" ADD COLUMN "bank_name" TEXT;
ALTER TABLE "suppliers" ADD COLUMN "bank_account_number" TEXT;
ALTER TABLE "suppliers" ADD COLUMN "bank_account_holder" TEXT;

-- A bank account is complete or absent
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_bank_account_check" CHECK (
  ("bank_name" IS NULL AND "bank_account_number" IS NULL AND "bank_account_holder" IS NULL)
  OR ("bank_name" IS NOT NULL AND "bank_account_number" IS NOT NULL AND "bank_account_holder" IS NOT NULL)
);

-- Suppliers that already exist sell whatever their price list and POs say; spareparts if unknown
UPDATE "suppliers" s SET "categories" = COALESCE(
  (
    SELECT array_agg(DISTINCT CASE i."kind"
      WHEN 'TIRE' THEN 'TIRE'::"SupplierCategory"
      WHEN 'SERVICE' THEN 'RETREAD'::"SupplierCategory"
      ELSE 'PART'::"SupplierCategory" END)
    FROM "inventory_items" i
    WHERE i."id" IN (
      SELECT p."item_id" FROM "inventory_item_prices" p WHERE p."supplier_id" = s."id"
      UNION
      SELECT l."item_id" FROM "purchase_order_items" l
        JOIN "purchase_orders" o ON o."id" = l."purchase_order_id"
        WHERE o."supplier_id" = s."id" AND o."status" <> 'CANCELLED'
    )
  ),
  ARRAY['PART']::"SupplierCategory"[]
);

-- Old tires only have the supplier as free text. One supplier per name, ignoring
-- punctuation and case; the most used spelling wins.
WITH spelling AS (
  SELECT regexp_replace(lower("supplier_name"), '[^a-z0-9]+', '', 'g') AS name_key,
         "supplier_name" AS name, count(*) AS used
  FROM "tires"
  WHERE "supplier_id" IS NULL AND btrim(COALESCE("supplier_name", '')) <> ''
  GROUP BY 1, 2
), chosen AS (
  SELECT DISTINCT ON (name_key) name_key, name
  FROM spelling WHERE name_key <> '' ORDER BY name_key, used DESC, name
)
INSERT INTO "suppliers" ("id", "name", "categories", "updated_at")
SELECT gen_random_uuid(), btrim(c.name),
  -- PT Boxer sells finished retreads and retreads our own casings
  CASE WHEN c.name ILIKE '%boxer%'
    THEN ARRAY['TIRE', 'RETREAD']::"SupplierCategory"[]
    ELSE ARRAY['TIRE']::"SupplierCategory"[] END,
  now()
FROM chosen c
WHERE NOT EXISTS (
  SELECT 1 FROM "suppliers" s
  WHERE s."deleted_at" IS NULL
    AND regexp_replace(lower(s."name"), '[^a-z0-9]+', '', 'g') = c.name_key
);

UPDATE "tires" t SET "supplier_id" = s."id", "supplier_name" = s."name"
FROM "suppliers" s
WHERE t."supplier_id" IS NULL
  AND s."deleted_at" IS NULL
  AND regexp_replace(lower(t."supplier_name"), '[^a-z0-9]+', '', 'g')
    = regexp_replace(lower(s."name"), '[^a-z0-9]+', '', 'g')
  AND btrim(COALESCE(t."supplier_name", '')) <> '';
