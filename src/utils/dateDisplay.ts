// Webview-safe (no vscode, no DOM): the extension, its webviews and the Orca plugin format dates here.
import { plural } from "./plural";

export type RelativeAgeUnit = "now" | "minute" | "hour" | "day" | "week" | "month" | "year";

/**
 * How long ago `date` was, in the largest unit that fits: under a minute is
 * "now", weeks cover 7–29 days, months count 30-day blocks.
 */
export function relativeAge(date: Date, now: Date = new Date()): { unit: RelativeAgeUnit; count: number } {
  const diffMs = now.getTime() - date.getTime();
  const diffSeconds = Math.floor(diffMs / 1000);
  const diffMinutes = Math.floor(diffMs / (1000 * 60));
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const diffMonths = Math.floor(diffDays / 30);

  if (diffSeconds < 60) { return { unit: "now", count: 0 }; }
  if (diffMinutes < 60) { return { unit: "minute", count: diffMinutes }; }
  if (diffHours < 24) { return { unit: "hour", count: diffHours }; }
  if (diffDays < 7) { return { unit: "day", count: diffDays }; }
  if (diffDays < 30) { return { unit: "week", count: Math.floor(diffDays / 7) }; }
  if (diffMonths < 12) { return { unit: "month", count: diffMonths }; }
  return { unit: "year", count: Math.floor(diffDays / 365) };
}

const SHORT_AGE_SUFFIX: Record<Exclude<RelativeAgeUnit, "now">, string> = {
  minute: "m", hour: "h", day: "d", week: "w", month: "mo", year: "y",
};

/**
 * Formats a date as a concise relative time string
 * @param date The date to format
 * @returns A string like "now", "5m", "1h", "2d", "1w", "1mo", "1y"
 */
export function formatRelativeDate(date: Date): string {
  const { unit, count } = relativeAge(date);
  return unit === "now" ? "now" : `${count}${SHORT_AGE_SUFFIX[unit]}`;
}

/**
 * Format a date as a human-readable relative string with full words, e.g. "3 days ago".
 * Suitable for tooltips where space is not a concern.
 */
export function formatRelativeDateLong(date: Date): string {
  const { unit, count } = relativeAge(date);
  return unit === "now" ? "just now" : `${plural(count, unit)} ago`;
}

/** `relative`: `2h`, `3d`. `exact`: `2026-12-14 14:47` in local time. */
export type DateFormat = "relative" | "exact";

export const DATE_FORMATS: readonly DateFormat[] = ["relative", "exact"];

/** Formats a date as `YYYY-MM-DD HH:mm` in local time: on a busy day, the minute tells commits apart. */
export function formatExactDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Formats a commit or file date the way the `dateFormat` setting asks. */
export function formatDisplayDate(date: Date, format: DateFormat): string {
  return format === "exact" ? formatExactDateTime(date) : formatRelativeDate(date);
}

/** Formats a date for a tooltip, which has room for both: `2h (2026-12-14 14:47)`. */
export function formatTooltipDateTime(date: Date): string {
  return `${formatRelativeDate(date)} (${formatExactDateTime(date)})`;
}
