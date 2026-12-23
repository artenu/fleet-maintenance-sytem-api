import request from 'supertest';
import type { App } from 'supertest/types.js';
import { seedInventory } from '../prisma/inventory-seed.js';
import { UserRole } from '../src/generated/prisma/enums.js';
import {
  createTestApp,
  createUser,
  resetDatabase,
  type TestApp,
} from './helpers/test-app.js';
import { PDF_BYTES, uploadFile } from './helpers/uploads.js';

const PASSWORD = 'Purchasing-Password-123';

interface Line {
  tires: Array<{ id: string; serialNumber: string; returnedAt: string | null }>;
  id: string;
  item: { id: string; itemCode: string };
  quantity: number;
  receivedQuantity: number;
  listPrice: string | null;
  netUnitPrice: string | null;
  priceListPrice: { netPrice: string } | null;
  requests: Array<{ id: string; requestNumber: string }>;
}
interface Request {
  id: string;
  requestNumber: string;
  status: string;
  statusReason: string | null;
  items: Array<{
    id: string;
    item: { id: string };
    quantity: number;
    notes: string | null;
    order: { poNumber: string } | null;
  }>;
}
interface Order {
  id: string;
  createdByRole: string | null;
  approvedByName: string | null;
  approvedByRole: string | null;
  poNumber: string;
  status: string;
  isLate: boolean;
  daysToDelivery: number | null;
  requestedDeliveryDate: string;
  totals: { grandTotal: string; uninvoicedAmount: string } | null;
  items: Line[];
}

const isoDay = (offset: number): string =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe('Service visits & purchasing PO → DO → invoice → payment (e2e)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  const tokens = {} as Record<UserRole, string>;
  const items = new Map<string, string>();
  const plans = new Map<string, string>();
  let truck: string;
  let supplier: string;
  let order: Order;
  let invoiceId: string;

  const as = (role: UserRole) => ({
    get: (path: string) =>
      http.get(`/api/v1${path}`).set('Authorization', tokens[role]),
    post: (path: string, body: object) =>
      http.post(`/api/v1${path}`).set('Authorization', tokens[role]).send(body),
    patch: (path: string, body: object) =>
      http
        .patch(`/api/v1${path}`)
        .set('Authorization', tokens[role])
        .send(body),
  });
  const stockOf = async (code: string): Promise<number> =>
    (
      await as(UserRole.WAREHOUSE_ADMIN)
        .get(`/inventory-items/${items.get(code)}`)
        .expect(200)
    ).body.data.stockQuantity as number;
  const upload = (role: UserRole, category: string) =>
    uploadFile(http, tokens[role], category, {
      content: PDF_BYTES,
      name: 'dokumen.pdf',
    });

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer() as App);
    await resetDatabase(ctx.prisma);
    await seedInventory(ctx.prisma);
    for (const role of Object.values(UserRole)) {
      const email = `${role.toLowerCase()}@purchasing.test`;
      await createUser(ctx, { email, password: PASSWORD, role });
      const res = await http
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(200);
      tokens[role] = `Bearer ${res.body.data.accessToken as string}`;
    }
    const admin = as(UserRole.ADMIN);
    truck = (
      await admin
        .post('/vehicles', {
          unitCode: 'TRK-PO',
          plateNumber: 'B 7001 PO',
          model: 'Ranger FG 260 TH',
          initialOdometerKm: 50_000,
        })
        .expect(201)
    ).body.data.id as string;
    const list = await admin.get('/inventory-items?limit=100').expect(200);
    (list.body.data as Array<{ id: string; itemCode: string }>).forEach((i) =>
      items.set(i.itemCode, i.id),
    );
    const planList = await admin.get('/service-plans').expect(200);
    (planList.body.data as Array<{ id: string; code: string }>).forEach((p) =>
      plans.set(p.code, p.id),
    );
    for (const [code, counted] of [
      ['OIL-ENGINE-15W40', 30],
      ['FLT-OIL-ENGINE', 1],
    ] as const) {
      await as(UserRole.WAREHOUSE_HEAD)
        .post(`/inventory-items/${items.get(code)}/adjust`, {
          countedQuantity: counted,
          reason: 'Stok awal',
        })
        .expect(201);
    }
    supplier = (
      await as(UserRole.FINANCE)
        .post('/suppliers', {
          name: 'PT Tempo 30',
          categories: ['TIRE', 'RETREAD', 'PART'],
          paymentTermDays: 30,
        })
        .expect(201)
    ).body.data.id as string;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  // ---------------------------------------------------------------- suppliers

  it('warehouse adds a supplier; only Finance & Admin set terms and bank account', async () => {
    const warehouse = as(UserRole.WAREHOUSE_ADMIN);
    const base = { name: 'PT Boxer (Karet Medan)', categories: ['RETREAD'] };
    await as(UserRole.MECHANIC).post('/suppliers', base).expect(403);
    await warehouse.post('/suppliers', { name: 'Tanpa jenis' }).expect(422);
    await warehouse
      .post('/suppliers', { ...base, bankName: 'BCA' })
      .expect(403);
    const created = await warehouse.post('/suppliers', base).expect(201);
    const id = created.body.data.id as string;

    // the same supplier typed differently
    await warehouse
      .post('/suppliers', { ...base, name: 'pt boxer karet medan' })
      .expect(409);

    const finance = as(UserRole.FINANCE);
    await finance.patch(`/suppliers/${id}`, { bankName: 'BCA' }).expect(422);
    await finance.patch(`/suppliers/${id}`, { taxNumber: '123' }).expect(422);
    const paid = await finance
      .patch(`/suppliers/${id}`, {
        paymentTermDays: 14,
        taxNumber: '01.234.567.8-901.000',
        bankName: 'BCA',
        bankAccountNumber: '123-456-7890',
        bankAccountHolder: 'PT Boxer',
      })
      .expect(200);
    expect(paid.body.data).toMatchObject({
      taxNumber: '012345678901000',
      bankAccountNumber: '1234567890',
    });
    await warehouse
      .patch(`/suppliers/${id}`, { paymentTermDays: 0 })
      .expect(403);
    const edited = await warehouse
      .patch(`/suppliers/${id}`, { phone: '0811' })
      .expect(200);
    expect(edited.body.data).toMatchObject({
      phone: '0811',
      paymentTermDays: 14,
      bankAccountNumber: null, // hidden from the warehouse, still stored
    });
    const list = await finance.get('/suppliers').expect(200);
    const stored = (
      list.body.data as Array<{ id: string; bankAccountNumber: string }>
    ).find((row) => row.id === id);
    expect(stored?.bankAccountNumber).toBe('1234567890');

    // a retread vendor cannot receive a sparepart PO
    const wrong = await as(UserRole.FINANCE)
      .post('/purchase-orders', {
        supplierId: id,
        requestedDeliveryDate: isoDay(3),
        items: [{ itemId: items.get('OIL-ENGINE-15W40'), quantity: 1 }],
      })
      .expect(422);
    expect(wrong.body.errors[0].field).toBe('supplierId');
    await warehouse.patch(`/suppliers/${id}`, { isActive: false }).expect(200);
  });

  // ---------------------------------------------------------------- service

  it('lists every truck with its most urgent job in one call', async () => {
    const res = await as(UserRole.VIEWER).get('/service-status').expect(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({
      vehicle: { id: truck, unitCode: 'TRK-PO' },
      chassis: null,
      currentKm: 50_000,
      status: 'NO_RECORD',
    });
    expect(res.body.data[0].summary.noRecordCount).toBeGreaterThan(0);
  });

  it('records a service visit with several jobs, all or nothing', async () => {
    const body = (jobs: object[]) => ({
      vehicleId: truck,
      odometerKm: 50_500,
      jobs,
    });
    await as(UserRole.HEAD_MECHANIC)
      .post(
        '/service-work',
        body([{ servicePlanId: plans.get('TH-ENGINE-OIL') }]),
      )
      .expect(403);
    await as(UserRole.WAREHOUSE_ADMIN)
      .post(
        '/service-work',
        body([
          { servicePlanId: plans.get('TH-ENGINE-OIL') },
          { servicePlanId: plans.get('TH-ENGINE-OIL') },
        ]),
      )
      .expect(422);
    // second filter is not in stock (1 pcs, 2 asked): nothing is issued
    await as(UserRole.WAREHOUSE_ADMIN)
      .post(
        '/service-work',
        body([
          { servicePlanId: plans.get('TH-ENGINE-OIL') },
          { servicePlanId: plans.get('TH-OIL-FILTER'), quantity: 2 },
        ]),
      )
      .expect(409);
    // an odometer never goes backwards (last reading: 50.000 KM)
    const backwards = await as(UserRole.WAREHOUSE_ADMIN)
      .post('/service-work', {
        ...body([{ servicePlanId: plans.get('TH-ENGINE-OIL') }]),
        odometerKm: 49_000,
      })
      .expect(409);
    expect(backwards.body.message).toBe(
      'Odometer tidak boleh mundur: pembacaan sebelumnya 50.000 KM',
    );
    expect(await stockOf('OIL-ENGINE-15W40')).toBe(30);

    const res = await as(UserRole.WAREHOUSE_ADMIN)
      .post(
        '/service-work',
        body([
          { servicePlanId: plans.get('TH-ENGINE-OIL') },
          { servicePlanId: plans.get('TH-OIL-FILTER') },
        ]),
      )
      .expect(201);
    expect(res.body.data).toMatchObject({
      unitCode: 'TRK-PO',
      odometerKm: 50_500,
    });
    expect(res.body.data.movements).toHaveLength(2);
    expect(await stockOf('OIL-ENGINE-15W40')).toBe(15);
    expect(await stockOf('FLT-OIL-ENGINE')).toBe(0);
    const fleet = await as(UserRole.VIEWER).get('/service-status').expect(200);
    const done = (
      fleet.body.data[0].items as Array<{
        plan: { code: string };
        status: string;
      }>
    ).filter((due) => due.status === 'OK');
    expect(done.map((due) => due.plan.code).sort()).toEqual([
      'TH-ENGINE-OIL',
      'TH-OIL-FILTER',
    ]);
  });

  it('chassis jobs need a coupled chassis', async () => {
    const chassisPlan = (
      await as(UserRole.VIEWER).get('/service-plans?target=CHASSIS').expect(200)
    ).body.data[0] as { id: string };
    await as(UserRole.WAREHOUSE_ADMIN)
      .post('/service-work', {
        vehicleId: truck,
        jobs: [{ servicePlanId: chassisPlan.id }],
      })
      .expect(409);
  });

  // ---------------------------------------------------------------- purchasing

  it('suggests what to buy, without prices, for the warehouse', async () => {
    await as(UserRole.WAREHOUSE_ADMIN)
      .patch(`/inventory-items/${items.get('FLT-OIL-ENGINE')}`, {
        minimumStock: 10,
      })
      .expect(200);
    const res = await as(UserRole.WAREHOUSE_ADMIN)
      .get('/purchasing/suggestions')
      .expect(200);
    const filter = (
      res.body.data as Array<{
        item: { itemCode: string };
        suggestedQuantity: number;
        stockQuantity: number;
      }>
    ).find((row) => row.item.itemCode === 'FLT-OIL-ENGINE');
    expect(filter).toMatchObject({ stockQuantity: 0, suggestedQuantity: 10 });
    expect(JSON.stringify(res.body.data)).not.toContain('netPrice');
  });

  it('the warehouse requests, Purchasing turns the request into a PO', async () => {
    const request = {
      neededDate: isoDay(3),
      notes: 'Servis berkala bulan ini',
      items: [
        {
          itemId: items.get('OIL-ENGINE-15W40'),
          quantity: 209,
          notes: 'Oli 1 drum',
        },
        { itemId: items.get('FLT-OIL-ENGINE'), quantity: 10 },
      ],
    };
    const gudang = as(UserRole.WAREHOUSE_ADMIN);
    const purchasing = as(UserRole.FINANCE);
    await purchasing.post('/purchase-requests', request).expect(403);
    await gudang
      .post('/purchase-requests', { ...request, neededDate: isoDay(-1) })
      .expect(422);
    const pr = (await gudang.post('/purchase-requests', request).expect(201))
      .body.data as Request;
    expect(pr.status).toBe('DRAFT');
    expect(pr.requestNumber).toMatch(/^PR-\d{6}-0001$/);
    // a draft stays with the warehouse; staff send it without the head
    await purchasing.get(`/purchase-requests/${pr.id}`).expect(404);
    await gudang.post(`/purchase-requests/${pr.id}/submit`, {}).expect(201);
    const inbox = (
      await purchasing.get('/purchase-requests?status=SUBMITTED').expect(200)
    ).body.data as Request[];
    expect(inbox.map((row) => row.id)).toContain(pr.id);

    const lineOf = (code: string) =>
      pr.items.find((line) => line.item.id === items.get(code));
    const oilLine = lineOf('OIL-ENGINE-15W40');
    const filterLine = lineOf('FLT-OIL-ENGINE');
    const draft = {
      supplierId: supplier,
      requestedDeliveryDate: isoDay(3),
      deliveryAddress: 'Gudang Pool',
      items: pr.items.map((line) => ({
        itemId: line.item.id,
        quantity: line.quantity,
        requestItemIds: [line.id],
      })),
    };
    // only Purchasing makes POs now
    await gudang.post('/purchase-orders', draft).expect(403);
    await purchasing
      .post('/purchase-orders', { ...draft, requestedDeliveryDate: isoDay(-1) })
      .expect(422);
    await purchasing
      .post('/purchase-orders', {
        ...draft,
        // the oil line cannot fill the filter request
        items: [
          {
            itemId: items.get('OIL-ENGINE-15W40'),
            quantity: 209,
            requestItemIds: [filterLine?.id],
          },
        ],
      })
      .expect(422);
    const created = await purchasing
      .post('/purchase-orders', draft)
      .expect(201);
    order = created.body.data as Order;
    expect(order).toMatchObject({ status: 'DRAFT', totals: null });
    expect(order.poNumber).toMatch(/^PO-\d{6}-0001$/);
    expect(
      order.items.every(
        (l) => l.requests[0]?.requestNumber === pr.requestNumber,
      ),
    ).toBe(true);
    // a request line goes on one PO only
    await purchasing.post('/purchase-orders', draft).expect(409);
    const ordered = (
      await gudang.get(`/purchase-requests/${pr.id}`).expect(200)
    ).body.data as Request;
    expect(ordered.status).toBe('ORDERED');
    expect(ordered.items.map((l) => l.order?.poNumber)).toEqual([
      order.poNumber,
      order.poNumber,
    ]);
    expect(oilLine?.notes).toBe('Oli 1 drum');
    await gudang
      .post(`/purchase-requests/${pr.id}/cancel`, { reason: 'Batal' })
      .expect(409);
    await purchasing
      .post(`/purchase-requests/${pr.id}/reject`, { reason: 'Batal' })
      .expect(409);

    await gudang.post(`/purchase-orders/${order.id}/submit`, {}).expect(403);
    await purchasing
      .post(`/purchase-orders/${order.id}/submit`, {})
      .expect(201);
    await purchasing
      .post(`/purchase-orders/${order.id}/submit`, {})
      .expect(409);
    const heads = await gudang.get('/users/division-heads').expect(200);
    expect(heads.body.data).toHaveLength(3);

    const forFinance = (
      await as(UserRole.FINANCE).get(`/purchase-orders/${order.id}`).expect(200)
    ).body.data as Order;
    expect(forFinance.status).toBe('SUBMITTED');
    expect(
      forFinance.items.find((l) => l.item.itemCode === 'FLT-OIL-ENGINE')
        ?.priceListPrice?.netPrice,
    ).toBe('156177.00');
    const forAdmin = (
      await as(UserRole.ADMIN).get(`/purchase-orders/${order.id}`).expect(200)
    ).body.data as Order;
    expect(forAdmin.items.some((l) => l.priceListPrice !== null)).toBe(true);
    const forMechanic = (
      await as(UserRole.HEAD_MECHANIC)
        .get(`/purchase-orders/${order.id}`)
        .expect(200)
    ).body.data as Order;
    expect(forMechanic.items.every((l) => l.priceListPrice === null)).toBe(
      true,
    );
    order = forFinance;
  });

  it('only Kepala Finance or Admin approves, with a price for every line', async () => {
    const [oil, filter] = [
      order.items.find((l) => l.item.itemCode === 'OIL-ENGINE-15W40'),
      order.items.find((l) => l.item.itemCode === 'FLT-OIL-ENGINE'),
    ];
    const prices = [
      { purchaseOrderItemId: oil?.id, listPrice: '40000', taxPercent: 11 },
      {
        purchaseOrderItemId: filter?.id,
        listPrice: '201000',
        discountPercent: 30,
        taxPercent: 11,
        saveToPriceList: true,
      },
    ];
    await as(UserRole.WAREHOUSE_ADMIN)
      .post(`/purchase-orders/${order.id}/approve`, {
        paymentTermDays: 30,
        items: prices,
      })
      .expect(403);
    for (const role of [UserRole.FINANCE, UserRole.VIEWER]) {
      await as(role)
        .post(`/purchase-orders/${order.id}/approve`, {
          paymentTermDays: 30,
          items: prices,
        })
        .expect(403);
    }
    await as(UserRole.FINANCE_HEAD)
      .post(`/purchase-orders/${order.id}/approve`, {
        paymentTermDays: 30,
        items: [prices[0]],
      })
      .expect(422);
    const res = await as(UserRole.FINANCE_HEAD)
      .post(`/purchase-orders/${order.id}/approve`, {
        paymentTermDays: 30,
        items: prices,
      })
      .expect(201);
    order = res.body.data as Order;
    // 209 × 44.400 + 10 × 156.177
    expect(order).toMatchObject({
      status: 'APPROVED',
      isLate: false,
      daysToDelivery: 3,
      totals: { grandTotal: '10841370.00' },
      createdByRole: 'FINANCE',
      approvedByRole: 'FINANCE_HEAD',
    });
    expect(order.approvedByName).toBeTruthy();
    const gudangView = (
      await as(UserRole.WAREHOUSE_ADMIN)
        .get(`/purchase-orders/${order.id}`)
        .expect(200)
    ).body.data as Order;
    expect(gudangView.totals).toBeNull();
    expect(gudangView.items.every((l) => l.listPrice === null)).toBe(true);
  });

  it('receives part of the PO with a signed DO; stock goes up at the PO price', async () => {
    const oil = order.items.find((l) => l.item.itemCode === 'OIL-ENGINE-15W40');
    const filter = order.items.find(
      (l) => l.item.itemCode === 'FLT-OIL-ENGINE',
    );
    const body = (attachmentIds: string[], quantity = 209) => ({
      purchaseOrderId: order.id,
      deliveryOrderNumber: 'SJ/0045',
      items: [
        { purchaseOrderItemId: oil?.id, quantity },
        { purchaseOrderItemId: filter?.id, quantity: 6, notes: '4 menyusul' },
      ],
      attachmentIds,
    });
    await as(UserRole.WAREHOUSE_ADMIN)
      .post('/goods-receipts', body([]))
      .expect(422);
    const photo = await upload(
      UserRole.WAREHOUSE_ADMIN,
      'DELIVERY_ORDER_DOCUMENT',
    );
    await as(UserRole.WAREHOUSE_ADMIN)
      .post('/goods-receipts', body([photo], 210))
      .expect(422);
    const res = await as(UserRole.WAREHOUSE_ADMIN)
      .post('/goods-receipts', body([photo]))
      .expect(201);
    expect(res.body.data).toMatchObject({
      deliveryOrderNumber: 'SJ/0045',
      poNumber: order.poNumber,
    });
    expect(res.body.data.attachments).toHaveLength(1);
    expect(await stockOf('OIL-ENGINE-15W40')).toBe(224);
    expect(await stockOf('FLT-OIL-ENGINE')).toBe(6);

    const finance = (
      await as(UserRole.FINANCE).get(`/purchase-orders/${order.id}`).expect(200)
    ).body.data as Order;
    expect(finance.status).toBe('PARTIALLY_RECEIVED');
    // 209 × 44.400 + 6 × 156.177
    expect(finance.totals?.uninvoicedAmount).toBe('10216662.00');
    const item = await as(UserRole.FINANCE)
      .get(`/inventory-items/${items.get('FLT-OIL-ENGINE')}`)
      .expect(200);
    expect(item.body.data.averageCost).toBe('156177.00');
    // a receipt from a PO is not reversed from the stock card
    const movements = await as(UserRole.WAREHOUSE_ADMIN)
      .get(
        `/inventory-movements?itemId=${items.get('FLT-OIL-ENGINE')}&type=RECEIPT`,
      )
      .expect(200);
    await as(UserRole.WAREHOUSE_ADMIN)
      .post(`/inventory-movements/${movements.body.data[0].id}/reverse`, {
        reason: 'salah',
      })
      .expect(409);
  });

  it('shows the PO as late once the requested date passes', async () => {
    await ctx.prisma.purchaseOrder.update({
      where: { id: order.id },
      data: { requestedDeliveryDate: new Date(`${isoDay(-2)}T00:00:00Z`) },
    });
    const late = await as(UserRole.WAREHOUSE_ADMIN)
      .get('/purchase-orders?late=true')
      .expect(200);
    expect(late.body.data).toHaveLength(1);
    expect(late.body.data[0]).toMatchObject({
      isLate: true,
      daysToDelivery: -2,
    });
  });

  it('holds an invoice that does not match PO × received, then pays it with proof', async () => {
    const doc = await upload(UserRole.FINANCE, 'SUPPLIER_INVOICE_DOCUMENT');
    await as(UserRole.WAREHOUSE_ADMIN)
      .post('/supplier-invoices', {})
      .expect(403);
    const res = await as(UserRole.FINANCE)
      .post('/supplier-invoices', {
        purchaseOrderId: order.id,
        invoiceNumber: 'INV-001',
        taxInvoiceNumber: '010.000-26.00000001',
        invoiceDate: isoDay(0),
        totalAmount: '10841370.00',
        attachmentIds: [doc],
      })
      .expect(201);
    invoiceId = res.body.data.id as string;
    expect(res.body.data).toMatchObject({
      status: 'ON_HOLD',
      expectedAmount: '10216662.00',
      difference: '624708.00',
      dueDate: isoDay(30),
      dueState: 'UPCOMING',
    });

    const proof = await upload(UserRole.FINANCE, 'PAYMENT_PROOF');
    const pay = (amount: string, ids: string[]) =>
      as(UserRole.FINANCE).post(`/supplier-invoices/${invoiceId}/payments`, {
        amount,
        method: 'TRANSFER',
        reference: 'BCA ref 123',
        attachmentIds: ids,
      });
    await pay('1000', [proof]).expect(409);
    await as(UserRole.FINANCE_HEAD)
      .post(`/supplier-invoices/${invoiceId}/release`, {
        reason: 'Sisa filter dikirim besok, tagihan penuh disepakati',
      })
      .expect(201);
    await pay('1000', []).expect(422);
    await pay('99999999', [proof]).expect(422);
    // whoever approved the PO does not also pay it
    await as(UserRole.FINANCE_HEAD)
      .post(`/supplier-invoices/${invoiceId}/payments`, {
        amount: '841370',
        method: 'TRANSFER',
        attachmentIds: [await upload(UserRole.FINANCE_HEAD, 'PAYMENT_PROOF')],
      })
      .expect(403);
    const partial = await pay('841370', [proof]).expect(201);
    expect(partial.body.data).toMatchObject({
      status: 'PARTIALLY_PAID',
      paidAmount: '841370.00',
      remainingAmount: '10000000.00',
    });
    const summary = await as(UserRole.FINANCE)
      .get('/supplier-invoices/summary')
      .expect(200);
    expect(summary.body.data).toMatchObject({
      outstandingTotal: '10000000.00',
      overdueCount: 0,
      onHoldCount: 0,
    });
    const proof2 = await upload(UserRole.FINANCE, 'PAYMENT_PROOF');
    const paid = await as(UserRole.FINANCE)
      .post(`/supplier-invoices/${invoiceId}/payments`, {
        amount: '10000000',
        method: 'COD',
        attachmentIds: [proof2],
      })
      .expect(201);
    expect(paid.body.data.status).toBe('PAID');
    expect(paid.body.data.payments[1].attachments).toHaveLength(1);

    const voided = await as(UserRole.FINANCE_HEAD)
      .post(`/supplier-payments/${paid.body.data.payments[1].id}/void`, {
        reason: 'Salah nominal',
      })
      .expect(201);
    expect(voided.body.data).toMatchObject({
      status: 'PARTIALLY_PAID',
      remainingAmount: '10000000.00',
    });
  });

  it('keeps invoice documents away from the warehouse', async () => {
    const invoice = await as(UserRole.FINANCE)
      .get(`/supplier-invoices/${invoiceId}`)
      .expect(200);
    const fileId = invoice.body.data.attachments[0].id as string;
    await as(UserRole.WAREHOUSE_ADMIN)
      .get(`/attachments/${fileId}`)
      .expect(404);
    await as(UserRole.FINANCE).get(`/attachments/${fileId}`).expect(200);
  });

  it('closes the rest of a partial PO and recaps the year for Finance', async () => {
    const closed = (
      await as(UserRole.ADMIN)
        .post(`/purchase-orders/${order.id}/close`, {
          reason: 'Sisa filter tidak tersedia',
        })
        .expect(201)
    ).body.data as Order;
    // the approver printed on the PO stays Finance even after Admin closes it
    expect(closed).toMatchObject({
      status: 'CLOSED',
      approvedByRole: 'FINANCE_HEAD',
      approvedByName: order.approvedByName,
    });
    const recap = await as(UserRole.FINANCE)
      .get(`/purchasing/recap?year=${isoDay(0).slice(0, 4)}`)
      .expect(200);
    expect(recap.body.data).toMatchObject({
      total: '10216662.00',
      paidTotal: '841370.00',
    });
    expect(recap.body.data.months).toHaveLength(12);
    await as(UserRole.WAREHOUSE_ADMIN).get('/purchasing/recap').expect(403);
    // management reads the money but records nothing
    await as(UserRole.VIEWER)
      .get(`/purchasing/recap?year=${isoDay(0).slice(0, 4)}`)
      .expect(200);
    await as(UserRole.VIEWER).get('/supplier-invoices').expect(200);
    await as(UserRole.VIEWER)
      .post(`/supplier-invoices/${invoiceId}/payments`, {})
      .expect(403);
  });

  it('keeps the activity log readable: who, what, on which PO', async () => {
    type Log = {
      action: string;
      actorName: string;
      actorRole: string;
      targetLabel: string;
    };
    const logs = async (query: string): Promise<Log[]> =>
      (await as(UserRole.VIEWER).get(`/audit-logs?${query}`).expect(200)).body
        .data as Log[];
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
    }).format(new Date());
    const found = await logs(
      `module=PURCHASING&search=${order.poNumber}&dateFrom=${today}&dateTo=${today}&limit=100`,
    );
    expect(found).toContainEqual(
      expect.objectContaining({
        action: 'purchase_order.approve',
        actorRole: 'FINANCE_HEAD',
        targetLabel: order.poNumber,
      }),
    );
    expect(found.every((log) => log.targetLabel === order.poNumber)).toBe(true);
    expect(await logs('dateTo=2020-01-01')).toEqual([]);
    const tires = await logs('module=TIRE');
    expect(tires.every((log) => log.action.startsWith('tire'))).toBe(true);
    await as(UserRole.FINANCE_HEAD).get('/audit-logs').expect(403);
  });

  it('a cancelled PO hands the request back; Purchasing may reject it, logged on the request', async () => {
    const gudang = as(UserRole.WAREHOUSE_ADMIN);
    const purchasing = as(UserRole.FINANCE);
    const filter = items.get('FLT-OIL-ENGINE') ?? '';
    const pr = (
      await gudang
        .post('/purchase-requests', {
          neededDate: isoDay(5),
          items: [{ itemId: filter, quantity: 4, notes: 'Stok servis' }],
        })
        .expect(201)
    ).body.data as Request;
    await gudang.post(`/purchase-requests/${pr.id}/submit`, {}).expect(201);
    const po = (
      await purchasing
        .post('/purchase-orders', {
          supplierId: supplier,
          requestedDeliveryDate: isoDay(5),
          items: [
            { itemId: filter, quantity: 4, requestItemIds: [pr.items[0].id] },
          ],
        })
        .expect(201)
    ).body.data as Order;
    await purchasing
      .post(`/purchase-orders/${po.id}/cancel`, { reason: 'Salah supplier' })
      .expect(201);
    const back = (await gudang.get(`/purchase-requests/${pr.id}`).expect(200))
      .body.data as Request;
    expect(back.status).toBe('SUBMITTED');
    expect(back.items[0].order).toBeNull();

    await gudang
      .post(`/purchase-requests/${pr.id}/reject`, { reason: 'x' })
      .expect(403);
    await purchasing
      .post(`/purchase-requests/${pr.id}/reject`, { reason: '' })
      .expect(422);
    const rejected = (
      await purchasing
        .post(`/purchase-requests/${pr.id}/reject`, {
          reason: 'Stok filter masih cukup',
        })
        .expect(201)
    ).body.data as Request;
    expect(rejected).toMatchObject({
      status: 'REJECTED',
      statusReason: 'Stok filter masih cukup',
    });
    // the warehouse fixes it (back to draft) or cancels it
    const fixed = (
      await gudang
        .patch(`/purchase-requests/${pr.id}`, {
          items: [{ itemId: filter, quantity: 2 }],
        })
        .expect(200)
    ).body.data as Request;
    expect(fixed).toMatchObject({ status: 'DRAFT', statusReason: null });
    await gudang
      .post(`/purchase-requests/${pr.id}/cancel`, { reason: 'Tidak jadi' })
      .expect(201);

    const logs = (
      await as(UserRole.VIEWER)
        .get(`/audit-logs?search=${pr.requestNumber}&limit=100`)
        .expect(200)
    ).body.data as Array<{ action: string; actorRole: string }>;
    expect(logs.map((log) => `${log.action} ${log.actorRole}`)).toEqual(
      expect.arrayContaining([
        'purchase_request.create WAREHOUSE_ADMIN',
        'purchase_request.submit WAREHOUSE_ADMIN',
        'purchase_request.order FINANCE',
        'purchase_request.release FINANCE',
        'purchase_request.reject FINANCE',
        'purchase_request.update WAREHOUSE_ADMIN',
        'purchase_request.cancel WAREHOUSE_ADMIN',
      ]),
    );
  });

  // ---------------------------------------------------------------- tires through a PO

  describe('tires through a PO, retread as a service PO, AFKIR sale by Finance', () => {
    let tireItem: string;
    const tireIds = new Map<string, string>();

    /** Draft → submit → approve at one price per line; returns the approved PO. */
    const approvedOrder = async (
      lines: Array<{ itemId: string; quantity: number; tireIds?: string[] }>,
      listPrice: string,
      pricing: Record<string, unknown> = {},
    ): Promise<Order> => {
      const purchasing = as(UserRole.FINANCE);
      const draft = (
        await purchasing
          .post('/purchase-orders', {
            supplierId: supplier,
            requestedDeliveryDate: isoDay(2),
            items: lines,
          })
          .expect(201)
      ).body.data as Order;
      await purchasing
        .post(`/purchase-orders/${draft.id}/submit`, {})
        .expect(201);
      return (
        await as(UserRole.FINANCE_HEAD)
          .post(`/purchase-orders/${draft.id}/approve`, {
            paymentTermDays: 30,
            items: draft.items.map((line) => ({
              purchaseOrderItemId: line.id,
              listPrice,
              taxPercent: 11,
              ...pricing,
            })),
          })
          .expect(201)
      ).body.data as Order;
    };

    const receive = async (
      po: Order,
      line: Record<string, unknown>,
      expected = 201,
    ) =>
      as(UserRole.WAREHOUSE_ADMIN)
        .post('/goods-receipts', {
          purchaseOrderId: po.id,
          deliveryOrderNumber: `SJ/${po.poNumber}`,
          items: [{ purchaseOrderItemId: po.items[0].id, ...line }],
          attachmentIds: [
            await upload(UserRole.WAREHOUSE_ADMIN, 'DELIVERY_ORDER_DOCUMENT'),
          ],
        })
        .expect(expected);

    beforeAll(async () => {
      const brand = await ctx.prisma.tireBrand.create({
        data: {
          name: 'Bridgestone',
          tier: 'TIER_1',
          toleranceMultiplier: '1.15',
        },
      });
      const category = await ctx.prisma.inventoryCategory.findUniqueOrThrow({
        where: { code: 'TIRE' },
      });
      await as(UserRole.ADMIN)
        .post('/inventory-items', {
          name: 'Ban Bridgestone 11.00R20',
          categoryId: category.id,
          unit: 'LITER',
          kind: 'TIRE',
          tireBrandId: brand.id,
          tireSize: '11.00R20',
        })
        .expect(422);
      tireItem = (
        await as(UserRole.ADMIN)
          .post('/inventory-items', {
            name: 'Ban Bridgestone 11.00R20',
            categoryId: category.id,
            unit: 'PCS',
            kind: 'TIRE',
            tireBrandId: brand.id,
            tireSize: '11.00R20',
            tireTreadPattern: 'Lug',
            minimumStock: 4,
          })
          .expect(201)
      ).body.data.id as string;
    });

    it('suggests tires below their minimum; never the retread service', async () => {
      const res = await as(UserRole.WAREHOUSE_ADMIN)
        .get('/purchasing/suggestions')
        .expect(200);
      const rows = res.body.data as Array<{
        item: { id: string; kind: string; itemCode: string };
        stockQuantity: number;
        suggestedQuantity: number;
      }>;
      expect(rows.find((row) => row.item.id === tireItem)).toMatchObject({
        item: { kind: 'TIRE' },
        stockQuantity: 0,
        suggestedQuantity: 4,
      });
      expect(rows.some((row) => row.item.itemCode === 'SVC-RETREAD')).toBe(
        false,
      );
    });

    it('keeps tires and spareparts on separate POs', async () => {
      const part = { itemId: items.get('OIL-ENGINE-15W40'), quantity: 209 };
      const tire = { itemId: tireItem, quantity: 1 };
      const draft = (lines: unknown[]) => ({
        supplierId: supplier,
        requestedDeliveryDate: isoDay(2),
        items: lines,
      });
      const purchasing = as(UserRole.FINANCE);
      await purchasing
        .post('/purchase-orders', draft([tire, part]))
        .expect(422);
      const po = (
        await purchasing.post('/purchase-orders', draft([tire])).expect(201)
      ).body.data as Order;
      await purchasing
        .patch(`/purchase-orders/${po.id}`, { items: [tire, part] })
        .expect(422);
      await purchasing
        .post(`/purchase-orders/${po.id}/cancel`, { reason: 'Uji satu jenis' })
        .expect(201);
    });

    it('registers each received tire by serial number at the PO price', async () => {
      await as(UserRole.FINANCE)
        .post('/purchase-orders', {
          supplierId: supplier,
          requestedDeliveryDate: isoDay(2),
          items: [{ itemId: tireItem, quantity: 1.5 }],
        })
        .expect(422);
      const po = await approvedOrder(
        [{ itemId: tireItem, quantity: 2 }],
        '3000000',
      );
      await receive(
        po,
        { quantity: 2, tires: [{ serialNumber: 'TB-001' }] },
        422,
      );
      await receive(
        po,
        {
          quantity: 2,
          tires: [{ serialNumber: 'TB-001' }, { serialNumber: 'tb-001' }],
        },
        422,
      );
      const receipt = await receive(po, {
        quantity: 2,
        tires: [
          { serialNumber: 'tb-001', productionYear: 2026 },
          { serialNumber: 'TB-002' },
        ],
      });
      expect(
        (receipt.body.data.items[0].tires as Array<{ serialNumber: string }>)
          .map((tire) => tire.serialNumber)
          .sort(),
      ).toEqual(['TB-001', 'TB-002']);
      await receive(
        await approvedOrder([{ itemId: tireItem, quantity: 1 }], '3000000'),
        { quantity: 1, tires: [{ serialNumber: 'TB-002' }] },
        409,
      );

      const list = await as(UserRole.FINANCE)
        .get('/tires?search=TB-00')
        .expect(200);
      for (const tire of list.body.data as Array<{
        id: string;
        serialNumber: string;
        purchasePrice: string;
        supplierName: string;
        retreadStatus: string;
        locationType: string;
        size: string;
      }>) {
        tireIds.set(tire.serialNumber, tire.id);
        // 3.000.000 + 11% PPN
        expect(tire).toMatchObject({
          purchasePrice: '3330000.00',
          supplierName: 'PT Tempo 30',
          retreadStatus: 'R0',
          locationType: 'WAREHOUSE',
          size: '11.00R20',
        });
      }
      const gudang = await as(UserRole.WAREHOUSE_ADMIN)
        .get(`/tires/${tireIds.get('TB-001')}`)
        .expect(200);
      expect(gudang.body.data.purchasePrice).toBeNull();
      const item = await as(UserRole.WAREHOUSE_ADMIN)
        .get(`/inventory-items/${tireItem}`)
        .expect(200);
      expect(item.body.data.stockQuantity).toBe(2);
      // tire stock is counted by serial number, never through the ledger
      await as(UserRole.WAREHOUSE_HEAD)
        .post(`/inventory-items/${tireItem}/adjust`, {
          countedQuantity: 5,
          reason: 'Opname',
        })
        .expect(409);
    });

    it('sends a tire to the retreader on a service PO; it comes back R1 at the PO price', async () => {
      const tb1 = tireIds.get('TB-001') ?? '';
      const retread = items.get('SVC-RETREAD') ?? '';
      // a new tire that was never used has nothing to retread
      await as(UserRole.FINANCE)
        .post('/purchase-orders', {
          supplierId: supplier,
          requestedDeliveryDate: isoDay(2),
          items: [{ itemId: retread, quantity: 1, tireIds: [tb1] }],
        })
        .expect(409);
      const mechanic = as(UserRole.HEAD_MECHANIC);
      await mechanic
        .post(`/tires/${tb1}/mount`, { vehicleId: truck, position: 'H1' })
        .expect(200);
      await mechanic
        .post(`/tires/${tb1}/unmount`, { destination: 'RETREAD' })
        .expect(200);
      await as(UserRole.FINANCE)
        .post('/purchase-orders', {
          supplierId: supplier,
          requestedDeliveryDate: isoDay(2),
          items: [{ itemId: retread, quantity: 2, tireIds: [tb1] }],
        })
        .expect(422);
      const po = await approvedOrder(
        [{ itemId: retread, quantity: 1, tireIds: [tb1] }],
        '900000',
      );
      expect(po.items[0].tires).toMatchObject([
        { id: tb1, serialNumber: 'TB-001', returnedAt: null },
      ]);
      // the tire is on the PO: its return goes through the receipt
      await as(UserRole.ADMIN)
        .post(`/tires/${tb1}/retread-complete`, {})
        .expect(409);
      await receive(po, { quantity: 1, tireIds: [tireIds.get('TB-002')] }, 422);
      const receipt = await receive(po, { quantity: 1, tireIds: [tb1] });
      expect(receipt.body.data.items[0].tires).toMatchObject([
        { id: tb1, serialNumber: 'TB-001' },
      ]);
      const tire = await as(UserRole.FINANCE).get(`/tires/${tb1}`).expect(200);
      expect(tire.body.data).toMatchObject({
        retreadStatus: 'R1',
        locationType: 'WAREHOUSE',
      });
      const events = await as(UserRole.FINANCE)
        .get(`/tire-events?tireId=${tb1}&eventType=RETREADED`)
        .expect(200);
      expect(
        (events.body.data as Array<{ eventType: string; amount: string }>).find(
          (event) => event.eventType === 'RETREADED',
        ),
      ).toMatchObject({ amount: '999000.00' });
      const done = await as(UserRole.FINANCE)
        .get(`/purchase-orders/${po.id}`)
        .expect(200);
      expect(done.body.data.status).toBe('RECEIVED');
    });

    it('takes used tires straight from the warehouse, priced per batch; a cancelled PO returns them', async () => {
      const retread = items.get('SVC-RETREAD') ?? '';
      const brand = await ctx.prisma.tireBrand.findFirstOrThrow({
        where: { name: 'Bridgestone' },
      });
      const used: string[] = [];
      for (const serialNumber of ['TB-101', 'TB-102', 'TB-103']) {
        const res = await as(UserRole.ADMIN)
          .post('/tires', {
            serialNumber,
            brandId: brand.id,
            size: '11.00R20',
            retreadStatus: 'R1',
          })
          .expect(201);
        used.push(res.body.data.id as string);
      }
      const locations = async () =>
        (
          await ctx.prisma.tire.findMany({
            where: { id: { in: used } },
            orderBy: { serialNumber: 'asc' },
          })
        ).map((tire) => `${tire.locationType} ${tire.retreadStatus}`);
      const line = { itemId: retread, quantity: 3, tireIds: used };

      // approval takes them out of the ready stock, cancelling puts them back
      const cancelled = await approvedOrder([line], '800000');
      expect(await locations()).toEqual(Array(3).fill('RETREAD R1'));
      await as(UserRole.FINANCE_HEAD)
        .post(`/purchase-orders/${cancelled.id}/cancel`, {
          reason: 'Vendor penuh',
        })
        .expect(201);
      expect(await locations()).toEqual(Array(3).fill('WAREHOUSE R1'));

      const po = await approvedOrder([line], '2500000', {
        priceBasis: 'PER_BATCH',
      });
      expect(po).toMatchObject({
        totals: { subtotal: '2500000.00', grandTotal: '2775000.00' },
        items: [
          {
            priceBasis: 'PER_BATCH',
            netUnitPrice: '925000.00',
            lineTotal: '2775000.00',
          },
        ],
      });
      await receive(po, { quantity: 3, tireIds: used });
      expect(await locations()).toEqual(Array(3).fill('WAREHOUSE R2'));
      const done = await as(UserRole.FINANCE)
        .get(`/purchase-orders/${po.id}`)
        .expect(200);
      expect(done.body.data).toMatchObject({
        status: 'RECEIVED',
        totals: { receivedValue: '2775000.00' },
      });

      // a batch price is for retread services, and never a price-list price
      const draft = (
        await as(UserRole.FINANCE)
          .post('/purchase-orders', {
            supplierId: supplier,
            requestedDeliveryDate: isoDay(2),
            items: [{ itemId: tireItem, quantity: 1 }],
          })
          .expect(201)
      ).body.data as Order;
      await as(UserRole.FINANCE)
        .post(`/purchase-orders/${draft.id}/submit`, {})
        .expect(201);
      await as(UserRole.FINANCE_HEAD)
        .post(`/purchase-orders/${draft.id}/approve`, {
          paymentTermDays: 30,
          items: [
            {
              purchaseOrderItemId: draft.items[0].id,
              listPrice: '1',
              priceBasis: 'PER_BATCH',
            },
          ],
        })
        .expect(422);
    });

    it('a tire refused by the vendor comes back as AFKIR and is never billed', async () => {
      const retread = items.get('SVC-RETREAD') ?? '';
      const brand = await ctx.prisma.tireBrand.findFirstOrThrow({
        where: { name: 'Bridgestone' },
      });
      const sent: string[] = [];
      for (const serialNumber of ['TB-301', 'TB-302', 'TB-303']) {
        const res = await as(UserRole.ADMIN)
          .post('/tires', {
            serialNumber,
            brandId: brand.id,
            size: '11.00R20',
            retreadStatus: 'R1',
          })
          .expect(201);
        sent.push(res.body.data.id as string);
      }
      const [good, cracked, worn] = sent;
      const finance = as(UserRole.FINANCE);
      const tire = async (id: string) =>
        (await finance.get(`/tires/${id}`).expect(200)).body.data as Record<
          string,
          unknown
        >;
      const line = { itemId: retread, quantity: 3, tireIds: sent };
      expect(await tire(good)).toMatchObject({ retreadOrder: null });
      const po = await approvedOrder([line], '1000000');
      expect(await tire(good)).toMatchObject({
        lifecycleStatus: 'RETREAD',
        retreadOrder: { poNumber: po.poNumber, isAtVendor: true },
      });

      const refuse = (tireId: string) => ({ tireId, reason: 'Casing retak' });
      // the same tire cannot be both retreaded and refused
      await receive(
        po,
        { quantity: 1, tireIds: [good], rejectedTires: [refuse(good)] },
        422,
      );
      await receive(po, { quantity: 0 }, 422);
      // a receipt with refused tires only
      const refused = await receive(po, {
        quantity: 0,
        rejectedTires: [refuse(worn)],
      });
      expect(refused.body.data.items[0].tires).toMatchObject([
        { id: worn, rejectReason: 'Casing retak' },
      ]);
      await receive(po, {
        quantity: 1,
        tireIds: [good],
        rejectedTires: [refuse(cracked)],
      });

      expect(await tire(good)).toMatchObject({
        retreadStatus: 'R2',
        lastPhysicalPercent: null,
        retreadOrder: null,
      });
      expect(await tire(cracked)).toMatchObject({
        retreadStatus: 'AFKIR',
        lifecycleStatus: 'PENDING_DISPOSAL',
      });
      const done = await finance.get(`/purchase-orders/${po.id}`).expect(200);
      expect(done.body.data).toMatchObject({
        status: 'RECEIVED',
        items: [
          { receivedQuantity: 1, rejectedQuantity: 2, remainingQuantity: 0 },
        ],
        totals: { grandTotal: '3330000.00', receivedValue: '1110000.00' },
      });
    });

    it('registers the type of a tire entered by Admin, so it can be ordered', async () => {
      const brand = await ctx.prisma.tireBrand.findFirstOrThrow({
        where: { name: 'Bridgestone' },
      });
      for (const serialNumber of ['TB-201', 'TB-202']) {
        await as(UserRole.ADMIN)
          .post('/tires', {
            serialNumber,
            brandId: brand.id,
            size: '10.00-20 16PR',
          })
          .expect(201);
      }
      const res = await as(UserRole.WAREHOUSE_ADMIN)
        .get('/inventory-items?kind=TIRE&limit=100')
        .expect(200);
      expect(
        (res.body.data as Array<{ tireSize: string }>).filter(
          (item) => item.tireSize === '10.00-20 16PR',
        ),
      ).toMatchObject([
        {
          itemCode: 'BAN-BRIDGESTONE-10.00-20-16PR',
          name: 'Ban Bridgestone 10.00-20 16PR',
          stockQuantity: 2,
        },
      ]);
    });

    it('the warehouse flags an AFKIR tire for sale; Finance records the price with proof; the recap shows the income', async () => {
      const tb2 = tireIds.get('TB-002') ?? '';
      const gudang = as(UserRole.WAREHOUSE_ADMIN);
      await gudang.post(`/tires/${tb2}/sale-request`, {}).expect(409);
      await as(UserRole.WAREHOUSE_HEAD)
        .post(`/tires/${tb2}/afkir`, { reason: 'Sobek di gudang' })
        .expect(200);
      await gudang
        .post(`/tires/${tb2}/sale-request`, { note: 'Casing masih bagus' })
        .expect(200);
      const pending = await as(UserRole.FINANCE)
        .get('/tires?status=PENDING_DISPOSAL')
        .expect(200);
      expect(pending.body.data).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: tb2,
            saleRequestNote: 'Casing masih bagus',
            saleRequestedByName: expect.any(String),
          }),
        ]),
      );
      const proof = await upload(UserRole.FINANCE, 'TIRE_SALE_PROOF');
      await as(UserRole.FINANCE)
        .post(`/tires/${tb2}/dispose`, {
          disposition: 'SOLD',
          reason: 'Dijual ke pengepul',
          salePrice: '400000',
          buyerName: 'CV Karet Bekas',
          attachmentIds: [proof],
        })
        .expect(200);
      const recap = await as(UserRole.FINANCE)
        .get(`/purchasing/recap?year=${isoDay(0).slice(0, 4)}`)
        .expect(200);
      expect(recap.body.data).toMatchObject({
        tireSalesTotal: '400000.00',
        tireSoldCount: 1,
      });
      const month = Number(isoDay(0).slice(5, 7));
      expect(recap.body.data.months[month - 1].tireSales).toBe('400000.00');
    });
  });
});
