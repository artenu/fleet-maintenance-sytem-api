import { Prisma } from '../../generated/prisma/client.js';

/** Every object the log can point at, with the name people know it by (deleted ones included). */
const TARGETS = Prisma.sql`
  SELECT 'tire' AS type, id, serial_number AS label FROM tires
  UNION ALL SELECT 'tire_brand', id, name FROM tire_brands
  UNION ALL SELECT 'vehicle', id, unit_code || ' · ' || plate_number FROM vehicles
  UNION ALL SELECT 'chassis', id, chassis_code FROM chassis
  UNION ALL SELECT 'vehicle_inspection', id, inspection_number FROM vehicle_inspections
  UNION ALL SELECT 'monthly_audit', a.id, v.unit_code || ' · ' || to_char(a.period_month, 'MM/YYYY')
    FROM monthly_audits a JOIN vehicles v ON v.id = a.vehicle_id
  UNION ALL SELECT 'inventory_item', id, item_code || ' · ' || name FROM inventory_items
  UNION ALL SELECT 'service_plan', id, name FROM service_plans
  UNION ALL SELECT 'service_record', r.id, p.name
    FROM service_records r JOIN service_plans p ON p.id = r.service_plan_id
  UNION ALL SELECT 'supplier', id, name FROM suppliers
  UNION ALL SELECT 'purchase_request', id, request_number FROM purchase_requests
  UNION ALL SELECT 'purchase_order', id, po_number FROM purchase_orders
  UNION ALL SELECT 'supplier_invoice', id, invoice_number FROM supplier_invoices
  UNION ALL SELECT 'user', id, name FROM users
  UNION ALL SELECT 'attachment', id, original_name FROM attachments
`;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SEARCH_LIMIT = 500;

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;

/** Names per object id, for the rows of one page. */
export async function findTargetLabels(
  db: Db,
  targetIds: (string | null)[],
): Promise<Map<string, string>> {
  const ids = [...new Set(targetIds)].filter(
    (id): id is string => id !== null && UUID.test(id),
  );
  if (ids.length === 0) {
    return new Map();
  }
  const rows = await db.$queryRaw<{ id: string; label: string }[]>`
    SELECT t.id::text AS id, t.label FROM (${TARGETS}) t
    WHERE t.id = ANY(${ids}::uuid[])`;
  return new Map(rows.map((row) => [row.id, row.label]));
}

/** Ids of the objects whose name contains the text (e.g. a serial number or unit code). */
export async function searchTargetIds(db: Db, text: string): Promise<string[]> {
  const pattern = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT t.id::text AS id FROM (${TARGETS}) t
    WHERE t.label ILIKE ${pattern} LIMIT ${SEARCH_LIMIT}`;
  return rows.map((row) => row.id);
}
