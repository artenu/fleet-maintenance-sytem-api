/** class-transformer helpers for @Transform(). */

export const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/** Codes & plate numbers: trimmed, single spaces, upper case ("b  9123 uek" → "B 9123 UEK"). */
export const normalizeCode = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string'
    ? value.trim().replace(/\s+/g, ' ').toUpperCase()
    : value;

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
