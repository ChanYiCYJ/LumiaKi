import type { D1Database, D1PreparedStatement, D1Result } from '@cloudflare/workers-types';
import { DEFAULT_LOCALE, type Locale } from '@/i18n/config';

export type Db = D1Database;

export function isoNow(): string {
  return new Date().toISOString();
}

export function isoAt(ms: number): string {
  return new Date(ms).toISOString();
}

export function newId(): string {
  return crypto.randomUUID();
}

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function toJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return 'null';
  }
}

export function changesOf(result: D1Result<unknown> | undefined): number {
  return Number(result?.meta?.changes ?? 0);
}

export function boolToInt(value: boolean): number {
  return value ? 1 : 0;
}

export function intToBool(value: unknown): boolean {
  return Number(value) === 1;
}

export function slugify(input: string, fallback = 'untitled'): string {
  const slug = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 80);
  if (slug) return slug;
  // Titles made only of CJK or symbols strip to an empty ASCII slug. Keep a
  // deterministic, URL-safe tail derived from the original code points instead
  // of a timestamp, so two different Chinese titles never collapse into one
  // tag/category row when created in the same millisecond.
  const encoded = [...input]
    .map((char) => char.codePointAt(0)?.toString(36) ?? '')
    .join('')
    .slice(0, 48);
  return encoded ? `${fallback}-${encoded}` : `${fallback}-${Date.now().toString(36)}`;
}

/**
 * The table name is limited to an internal allowlist because SQL identifiers
 * cannot be bound as parameters; every user-controlled component is bound.
 */
export async function allocateUniqueSlug(
  db: Db,
  table: 'posts' | 'pages',
  desired: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<string> {
  const base = slugify(desired);
  let candidate = base;
  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const row = await db
      .prepare(`SELECT id FROM ${table} WHERE slug = ? AND locale = ? LIMIT 1`)
      .bind(candidate, locale)
      .first<{ id: string }>();
    if (!row) return candidate;
    candidate = `${base}-${suffix}`;
  }
  return `${base}-${Date.now().toString(36)}`;
}

export function clampString(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export type StatementList = D1PreparedStatement[];
