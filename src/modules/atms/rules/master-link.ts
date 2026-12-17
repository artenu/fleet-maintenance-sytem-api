/** An FMS truck or chassis, reduced to what is needed to find its ATMS twin. */
export interface LinkableRow {
  id: string;
  code: string;
  plateNumber: string | null;
  externalRef: string | null;
  isDeleted: boolean;
}

export interface AtmsIdentity {
  id: string;
  code: string | null;
  plateNumber: string | null;
  isArchived: boolean;
}

export type LinkResult<T extends LinkableRow> =
  | { kind: 'linked'; row: T }
  | { kind: 'new' }
  | { kind: 'conflict'; message: string };

const plateKey = (plate: string | null): string =>
  (plate ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();

const conflict = (message: string) => ({ kind: 'conflict', message }) as const;

/**
 * Finds the FMS row of an ATMS record: by stored ATMS id, else by code or plate.
 * When code and plate point to different things nothing is guessed: linking the wrong
 * truck would mix up its tires, odometer and service history.
 */
export function findLink<T extends LinkableRow>(
  record: AtmsIdentity,
  rows: T[],
): LinkResult<T> {
  const byRef = rows.find((row) => row.externalRef === record.id);
  if (byRef) {
    return byRef.isDeleted
      ? conflict('Sudah dihapus di FMS, tapi masih ada di ATMS')
      : { kind: 'linked', row: byRef };
  }
  // a retired record may share its code with the unit that replaced it
  if (record.isArchived) {
    return { kind: 'new' };
  }
  const active = rows.filter((row) => !row.isDeleted);
  const plate = plateKey(record.plateNumber);
  const byCode = active.find((row) => row.code === record.code);
  const byPlate = plate
    ? active.find((row) => plateKey(row.plateNumber) === plate)
    : undefined;
  const match = byCode ?? byPlate;
  if (!match) {
    return { kind: 'new' };
  }
  if (byCode && byPlate && byCode.id !== byPlate.id) {
    return conflict(
      `Kode sama dengan ${byCode.code}, tapi platnya sama dengan ${byPlate.code} di FMS`,
    );
  }
  if (match.externalRef) {
    return conflict(`${match.code} di FMS sudah terhubung ke data ATMS lain`);
  }
  const fmsPlate = plateKey(match.plateNumber);
  if (plate && fmsPlate && plate !== fmsPlate) {
    return conflict(
      `Kode sama tapi plat beda: FMS ${match.plateNumber}, ATMS ${record.plateNumber}`,
    );
  }
  return { kind: 'linked', row: match };
}
