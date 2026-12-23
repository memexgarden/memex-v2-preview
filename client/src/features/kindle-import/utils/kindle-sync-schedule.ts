export const DEFAULT_SYNCS_PER_DAY = 4;

export function normalizeSyncsPerDay(value: number | undefined): number {
  if (value == null || !Number.isFinite(value)) {
    return DEFAULT_SYNCS_PER_DAY;
  }
  return Math.max(1, Math.min(24, Math.round(value)));
}
