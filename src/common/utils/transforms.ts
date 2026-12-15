/** class-transformer helpers for @Transform(). */

export const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/** Codes & plate numbers: trimmed, single spaces, upper case ("b  9123 uek" → "B 9123 UEK"). */
export const normalizeCode = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string'
    ? value.trim().replace(/\s+/g, ' ').toUpperCase()
    : value;

/** Part numbers are written with or without hyphens: "04477-JAE50" → "04477JAE50". */
export const toPartNumber = (value: string): string =>
  value.replace(/[\s-]+/g, '').toUpperCase();

/** Same as toPartNumber for a DTO field (string or list of strings). */
export const normalizePartNumber = ({ value }: { value: unknown }): unknown => {
  if (Array.isArray(value)) {
    return value.map((item: unknown) =>
      typeof item === 'string' ? toPartNumber(item) : item,
    );
  }
  return typeof value === 'string' ? toPartNumber(value) : value;
};

/** Query string booleans: "true"/"false" → boolean, anything else unchanged (fails @IsBoolean). */
export const toBoolean = ({ value }: { value: unknown }): unknown => {
  if (value === 'true' || value === true) {
    return true;
  }
  if (value === 'false' || value === false) {
    return false;
  }
  return value;
};

/** Query string lists: "A,B" or ["A","B"] → ["A","B"] (trimmed, empty items dropped). */
export const toStringList = ({ value }: { value: unknown }): unknown => {
  const items = Array.isArray(value) ? value : [value];
  if (!items.every((item) => typeof item === 'string')) {
    return value;
  }
  return (items as string[])
    .flatMap((item) => item.split(','))
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
};
