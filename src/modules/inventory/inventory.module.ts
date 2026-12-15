import { Module } from '@nestjs/common';
import { FleetModule } from '../fleet/fleet.module.js';
import { ServicePlansModule } from '../service-plans/service-plans.module.js';
import { InventoryItemsService } from './inventory-items.service.js';
import {
  InventoryCategoriesController,
  InventoryItemsController,
  InventoryMovementsController,
  ServiceWorkController,
  SuppliersController,
} from './inventory.controllers.js';
import { ItemPricesService } from './item-prices.service.js';
import { ServiceWorkService } from './service-work.service.js';
import { StockLedgerService } from './stock-ledger.service.js';
import { SuppliersService } from './suppliers.service.js';

/** Spareparts & consumables: catalog, price list, suppliers, stock ledger. */
@Module({
  imports: [FleetModule, ServicePlansModule],
  controllers: [
    InventoryCategoriesController,
    InventoryItemsController,
    InventoryMovementsController,
    ServiceWorkController,
    SuppliersController,
  ],
  providers: [
    InventoryItemsService,
    ItemPricesService,
    ServiceWorkService,
    StockLedgerService,
    SuppliersService,
  ],
  exports: [
    InventoryItemsService,
    ItemPricesService,
    StockLedgerService,
    SuppliersService,
  ],
})
export class InventoryModule {}
