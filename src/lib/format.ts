/**
 * Small UI formatters. Numbers and dates are en-US on purpose, matching the copy
 * system, the video and the OG image (P06).
 */
import { formatNumber, formatShortDate } from '@/core/copy';

export { formatNumber };

/** ISO timestamp or `YYYY-MM-DD` → `"Dec 9"` (UTC calendar day). */
export function formatDay(isoOrDate: string): string {
  return formatShortDate(isoOrDate.slice(0, 10));
}

/** Whole hours between two instants (never negative). */
export function hoursBetween(fromIso: string, nowMs: number): number {
  const from = Date.parse(fromIso);
  if (!Number.isFinite(from) || !Number.isFinite(nowMs)) return 0;
  return Math.max(0, Math.floor((nowMs - from) / 3_600_000));
}

/** `"@login"`. */
export function handle(login: string): string {
  return `@${login}`;
}
