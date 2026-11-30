export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
}

/**
 * Return this from a service/controller for list endpoints.
 * The response interceptor turns it into `{ data: items, meta }`.
 */
export class Paginated<T> {
  readonly items: T[];
  readonly meta: PaginationMeta;

  constructor(items: T[], meta: PaginationMeta) {
    this.items = items;
    this.meta = meta;
  }
}
