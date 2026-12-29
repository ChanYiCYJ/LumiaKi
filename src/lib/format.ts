import { site } from '@/config/site';

const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  timeZone: site.timeZone,
});

const shortDateFormatter = new Intl.DateTimeFormat('zh-CN', {
  month: 'short',
  day: 'numeric',
  timeZone: site.timeZone,
});

const archiveMonthFormatter = new Intl.DateTimeFormat('zh-CN', {
  month: 'long',
  timeZone: site.timeZone,
});

const yearFormatter = new Intl.DateTimeFormat('en', {
  year: 'numeric',
  timeZone: site.timeZone,
});

const monthFormatter = new Intl.DateTimeFormat('en', {
  month: '2-digit',
  timeZone: site.timeZone,
});

export function toDate(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

export function formatDate(value: string | Date): string {
  return dateFormatter.format(toDate(value));
}

export function formatShortDate(value: string | Date): string {
  return shortDateFormatter.format(toDate(value));
}

export function formatArchiveMonth(value: string | Date): string {
  return archiveMonthFormatter.format(toDate(value));
}

export function archiveParts(value: string | Date): { year: string; month: string; monthLabel: string } {
  const date = toDate(value);
  return {
    year: yearFormatter.format(date),
    month: monthFormatter.format(date),
    monthLabel: archiveMonthFormatter.format(date),
  };
}

export function formatReadingTime(minutes: number): string {
  return `${Math.max(1, Math.round(minutes))} 分钟阅读`;
}

export function formatIsoDate(value: string | Date): string {
  return toDate(value).toISOString();
}

export function equalsIgnoreCase(a: string, b: string): boolean {
  return a.toLocaleLowerCase() === b.toLocaleLowerCase();
}
