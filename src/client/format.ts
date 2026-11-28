export function bytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return "";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

import { getLang, t } from "./i18n";


export function relative(ms: number): string {
  const diff = ms - Date.now();
  const abs = Math.abs(diff);
  const table: [number, Intl.RelativeTimeFormatUnit][] = [
    [60_000, "second"],
    [3_600_000, "minute"],
    [86_400_000, "hour"],
    [30 * 86_400_000, "day"],
    [365 * 86_400_000, "month"],
    [Infinity, "year"],
  ];
  const div: Record<string, number> = { second: 1000, minute: 60_000, hour: 3_600_000, day: 86_400_000, month: 30 * 86_400_000, year: 365 * 86_400_000 };
  const unit = table.find(([limit]) => abs < limit)![1];
  return new Intl.RelativeTimeFormat(getLang(), { numeric: "auto" }).format(Math.round(diff / div[unit]!), unit);
}

export function dateTime(ms: number): string {
  return new Date(ms).toLocaleString(getLang(), { dateStyle: "medium", timeStyle: "short" });
}

/** Readable form of a URL: percent-encoded parts (e.g. a 中文 slug) shown as text. */
export function displayUrl(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

/** Display form of a URL: no protocol, no trailing slash. */
export function shortUrl(url: string): string {
  return displayUrl(url).replace(/^https?:\/\//, "").replace(/\/$/, "");
}

export const expiryPresets = (): { label: string; seconds: number | null }[] => [
  { label: t.exNever, seconds: null },
  { label: t.ex1h, seconds: 3600 },
  { label: t.ex1d, seconds: 86400 },
  { label: t.ex7d, seconds: 7 * 86400 },
  { label: t.ex30d, seconds: 30 * 86400 },
  { label: t.ex1y, seconds: 365 * 86400 },
];
