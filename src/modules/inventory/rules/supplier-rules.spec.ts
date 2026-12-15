import {
  isBankAccountComplete,
  missingCategories,
  supplierNameKey,
} from './supplier-rules.js';

describe('supplier rules', () => {
  it('treats punctuation and case as the same supplier', () => {
    expect(supplierNameKey('PT Boxer (Karet Medan)')).toBe(
      supplierNameKey('pt. boxer karet medan'),
    );
  });

  it('lists what the supplier does not sell', () => {
    expect(missingCategories(['TIRE'], ['TIRE', 'SERVICE'])).toEqual([
      'RETREAD',
    ]);
    expect(missingCategories(['PART'], ['PART', 'PART'])).toEqual([]);
  });

  it('needs the whole bank account or none of it', () => {
    const none = {
      bankName: null,
      bankAccountNumber: null,
      bankAccountHolder: null,
    };
    expect(isBankAccountComplete(none)).toBe(true);
    expect(isBankAccountComplete({ ...none, bankName: 'BCA' })).toBe(false);
  });
});
