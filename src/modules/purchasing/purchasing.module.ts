import { Module } from '@nestjs/common';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { ServicePlansModule } from '../service-plans/service-plans.module.js';
import { TiresModule } from '../tires/tires.module.js';
import { GoodsReceiptsService } from './goods-receipts.service.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import { PurchasingReportsService } from './purchasing-reports.service.js';
import {
  GoodsReceiptsController,
  PurchaseOrdersController,
  PurchasingReportsController,
  SupplierInvoicesController,
  SupplierPaymentsController,
} from './purchasing.controllers.js';
import { SupplierInvoicesService } from './supplier-invoices.service.js';

/** PO → DO (goods receipt) → supplier invoice → payment. */
@Module({
  imports: [
    InventoryModule,
    ServicePlansModule,
    AttachmentsModule,
    TiresModule,
  ],
  controllers: [
    PurchaseOrdersController,
    GoodsReceiptsController,
    SupplierInvoicesController,
    SupplierPaymentsController,
    PurchasingReportsController,
  ],
  providers: [
    PurchaseOrdersService,
    GoodsReceiptsService,
    SupplierInvoicesService,
    PurchasingReportsService,
  ],
})
export class PurchasingModule {}
