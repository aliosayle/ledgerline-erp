/**
 * Normalize a value for MySQL DATE columns (YYYY-MM-DD).
 * Accepts ISO timestamps (…T…Z), Date objects, and date-only strings.
 * Empty / whitespace → null (caller decides whether to skip the column update).
 */
export function toMysqlDate(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    const d = String(value.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(value).trim();
  if (!s) return null;
  // Prefer the calendar date prefix so ISO timestamps stay date-stable
  const datePart = s.includes('T') ? s.split('T')[0] : s.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? datePart : null;
}
