import {
  InventoryItemKind,
  SupplierCategory,
} from '../../../generated/prisma/enums.js';

/** What a supplier must sell to receive a PO line of this kind */
export const CATEGORY_OF_KIND: Record<InventoryItemKind, SupplierCategory> = {
  PART: SupplierCategory.PART,
  TIRE: SupplierCategory.TIRE,
  SERVICE: SupplierCategory.RETREAD,
};

export const CATEGORY_LABEL: Record<SupplierCategory, string> = {
  TIRE: 'ban baru',
  RETREAD: 'vulkanisir',
  PART: 'sparepart',
};

/** "PT Boxer (Karet Medan)" and "pt boxer karet medan" are the same supplier */
export function supplierNameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** Categories the PO needs but the supplier does not sell */
export function missingCategories(
  offered: SupplierCategory[],
  kinds: InventoryItemKind[],
): SupplierCategory[] {
  const needed = new Set(kinds.map((kind) => CATEGORY_OF_KIND[kind]));
  return [...needed].filter((category) => !offered.includes(category));
}

export interface BankAccount {
  bankName: string | null;
  bankAccountNumber: string | null;
  bankAccountHolder: string | null;
}

/** All three fields or none: half an account cannot be paid to */
export function isBankAccountComplete(account: BankAccount): boolean {
  const filled = [
    account.bankName,
    account.bankAccountNumber,
    account.bankAccountHolder,
  ].filter(Boolean).length;
  return filled === 0 || filled === 3;
}
