import { registerDecorator, type ValidationOptions } from 'class-validator';
import { isDateOnlyString } from '../utils/date.js';

/** Validates a real calendar date in "YYYY-MM-DD" form (e.g. rejects 2026-02-30). */
export function IsDateOnly(options?: ValidationOptions): PropertyDecorator {
  return (target: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isDateOnly',
      target: target.constructor,
      propertyName: String(propertyName),
      options: {
        message: `${String(propertyName)} harus tanggal valid berformat YYYY-MM-DD`,
        ...options,
      },
      validator: {
        validate: (value: unknown) => isDateOnlyString(value),
      },
    });
  };
}
