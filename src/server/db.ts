import { env } from 'cloudflare:workers';

export function getDb(): D1Database {
  const db = env.DB;
  if (!db) {
    throw new Error('D1 binding "DB" is not configured for this environment.');
  }
  return db;
}
