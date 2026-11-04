export const ALLOWED_PAGE_SIZES = [20, 25, 50, 100] as const;
export type PageSize = (typeof ALLOWED_PAGE_SIZES)[number];
export const DEFAULT_PAGE_SIZE: PageSize = 20;

/**
 * Coerce any input to an allowed page size. Zero, NaN and any value
 * outside ALLOWED_PAGE_SIZES fall back to `fallback`.
 */
export function normalizePageSize(value: unknown, fallback: PageSize = DEFAULT_PAGE_SIZE): PageSize {
  const num = typeof value === 'number' ? value : Number(value);
  return (ALLOWED_PAGE_SIZES as readonly number[]).includes(num) ? (num as PageSize) : fallback;
}

/**
 * Pages are 1-based. Returns undefined for unset or invalid input (zero,
 * negative, NaN, non-integer) so callers omit `page` and the API returns
 * the first page.
 */
export function normalizePage(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(num) && num >= 1 ? num : undefined;
}
