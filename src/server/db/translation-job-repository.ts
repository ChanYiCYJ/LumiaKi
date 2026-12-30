import type { Db } from './repository';
import { changesOf, isoNow, newId } from './repository';
import type { Locale } from '@/i18n/config';

export type TranslationJobStatus = 'queued' | 'running' | 'completed' | 'failed';
export type TranslationJobTrigger = 'manual' | 'source_published' | 'retry';
export type TranslationEntityType = 'post' | 'page';

export interface TranslationJobRecord {
  id: string;
  entityType: TranslationEntityType;
  /** Source post id, or source page id when entityType is "page". */
  sourcePostId: string;
  translationGroupId: string;
  sourceLocale: string;
  sourceRevisionId: string;
  targetLocale: Locale;
  /** Target post id, or target page id when entityType is "page". */
  targetPostId: string | null;
  targetRevisionId: string | null;
  status: TranslationJobStatus;
  trigger: TranslationJobTrigger;
  providerId: string | null;
  modelId: string | null;
  optimize: boolean;
  useSearch: boolean;
  instructions: string | null;
  searchQuery: string | null;
  actorId: string | null;
  attempts: number;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
}

interface TranslationJobRow {
  id: string;
  entity_type: string;
  source_post_id: string;
  translation_group_id: string;
  source_locale: string;
  source_revision_id: string;
  target_locale: string;
  target_post_id: string | null;
  target_revision_id: string | null;
  status: string;
  trigger: string;
  provider_id: string | null;
  model_id: string | null;
  optimize: number;
  use_search: number;
  instructions: string | null;
  search_query: string | null;
  actor_id: string | null;
  attempts: number;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  updated_at: string;
}

const JOB_COLUMNS = `id, entity_type, source_post_id, translation_group_id, source_locale,
  source_revision_id, target_locale, target_post_id, target_revision_id, status, trigger,
  provider_id, model_id, optimize, use_search, instructions, actor_id, attempts,
  search_query,
  error_code, error_message, created_at, started_at, finished_at, updated_at`;

function mapJob(row: TranslationJobRow): TranslationJobRecord {
  return {
    id: row.id,
    entityType: row.entity_type === 'page' ? 'page' : 'post',
    sourcePostId: row.source_post_id,
    translationGroupId: row.translation_group_id,
    sourceLocale: row.source_locale,
    sourceRevisionId: row.source_revision_id,
    targetLocale: row.target_locale as Locale,
    targetPostId: row.target_post_id,
    targetRevisionId: row.target_revision_id,
    status: row.status as TranslationJobStatus,
    trigger: row.trigger as TranslationJobTrigger,
    providerId: row.provider_id,
    modelId: row.model_id,
    optimize: Number(row.optimize) === 1,
    useSearch: Number(row.use_search) === 1,
    instructions: row.instructions,
    searchQuery: row.search_query,
    actorId: row.actor_id,
    attempts: Number(row.attempts ?? 0),
    errorCode: row.error_code,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    updatedAt: row.updated_at,
  };
}

export interface CreateTranslationJobInput {
  entityType?: TranslationEntityType;
  sourcePostId: string;
  translationGroupId: string;
  sourceLocale: Locale;
  sourceRevisionId: string;
  targetLocale: Locale;
  trigger: TranslationJobTrigger;
  providerId: string | null;
  modelId: string | null;
  optimize: boolean;
  useSearch: boolean;
  instructions: string | null;
  searchQuery?: string;
  actorId: string | null;
}

/**
 * D1 persistence for translation jobs. The partial unique index on
 * (group, locale, source revision) for active jobs allows INSERT retries to be
 * idempotent; completed/failed history is preserved.
 */
export class TranslationJobRepository {
  constructor(private readonly db: Db) {}

  async findActive(
    entityType: TranslationEntityType,
    translationGroupId: string,
    targetLocale: Locale,
    sourceRevisionId: string,
  ): Promise<TranslationJobRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT ${JOB_COLUMNS} FROM translation_jobs
         WHERE entity_type = ? AND translation_group_id = ? AND target_locale = ? AND source_revision_id = ?
           AND status IN ('queued', 'running')
         ORDER BY created_at DESC LIMIT 1`,
      )
      .bind(entityType, translationGroupId, targetLocale, sourceRevisionId)
      .first<TranslationJobRow>();
    return row ? mapJob(row) : null;
  }

  async getById(id: string): Promise<TranslationJobRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${JOB_COLUMNS} FROM translation_jobs WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<TranslationJobRow>();
    return row ? mapJob(row) : null;
  }

  async listForGroup(
    translationGroupId: string,
    limit = 30,
    entityType: TranslationEntityType = 'post',
  ): Promise<TranslationJobRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT ${JOB_COLUMNS} FROM translation_jobs
         WHERE entity_type = ? AND translation_group_id = ?
         ORDER BY created_at DESC LIMIT ?`,
      )
      .bind(entityType, translationGroupId, Math.min(Math.max(limit, 1), 100))
      .all<TranslationJobRow>();
    return (results ?? []).map(mapJob);
  }

  async listLatestForTarget(
    targetPostId: string,
    entityType: TranslationEntityType = 'post',
  ): Promise<TranslationJobRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT ${JOB_COLUMNS} FROM translation_jobs
         WHERE entity_type = ? AND target_post_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .bind(entityType, targetPostId)
      .first<TranslationJobRow>();
    return row ? mapJob(row) : null;
  }

  /** Queued jobs across posts and pages; manual requests are handled first. */
  async listQueued(limit = 4): Promise<TranslationJobRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT ${JOB_COLUMNS} FROM translation_jobs
         WHERE status = 'queued'
         ORDER BY CASE WHEN trigger = 'manual' THEN 0 ELSE 1 END, created_at
         LIMIT ?`,
      )
      .bind(Math.min(Math.max(limit, 1), 20))
      .all<TranslationJobRow>();
    return (results ?? []).map(mapJob);
  }

  /**
   * A Worker can be canceled mid-run (for example after waitUntil's grace
   * window). Mark old running rows failed so the queue and editor can recover.
   */
  async failStaleRunning(before: string): Promise<number> {
    const now = isoNow();
    const result = await this.db
      .prepare(
        `UPDATE translation_jobs
         SET status = 'failed', error_code = 'TRANSLATION_INTERRUPTED',
             error_message = '翻译任务执行被中断，请重新发起翻译。',
             finished_at = ?, updated_at = ?
         WHERE status = 'running' AND updated_at < ?`,
      )
      .bind(now, now, before)
      .run();
    return changesOf(result);
  }

  async create(
    input: CreateTranslationJobInput,
  ): Promise<{ job: TranslationJobRecord; created: boolean }> {
    const entityType = input.entityType ?? 'post';
    const active = await this.findActive(
      entityType,
      input.translationGroupId,
      input.targetLocale,
      input.sourceRevisionId,
    );
    if (active) return { job: active, created: false };
    const id = newId();
    const now = isoNow();
    try {
      await this.db
        .prepare(
          `INSERT INTO translation_jobs
            (id, entity_type, source_post_id, translation_group_id, source_locale,
             source_revision_id, target_locale, status, trigger, provider_id, model_id,
             optimize, use_search, instructions, search_query, actor_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          entityType,
          input.sourcePostId,
          input.translationGroupId,
          input.sourceLocale,
          input.sourceRevisionId,
          input.targetLocale,
          input.trigger,
          input.providerId,
          input.modelId,
          input.optimize ? 1 : 0,
          input.useSearch ? 1 : 0,
          input.instructions,
          input.searchQuery ?? null,
          input.actorId,
          now,
          now,
        )
        .run();
    } catch (error) {
      const raced = await this.findActive(
        entityType,
        input.translationGroupId,
        input.targetLocale,
        input.sourceRevisionId,
      );
      if (raced) return { job: raced, created: false };
      throw error;
    }
    const job = await this.getById(id);
    if (!job) throw new Error('Failed to create translation job');
    return { job, created: true };
  }

  /** Atomically moves a queued job to running. Returns false if already claimed. */
  async claim(id: string): Promise<boolean> {
    const now = isoNow();
    const result = await this.db
      .prepare(
        `UPDATE translation_jobs
         SET status = 'running', started_at = ?, updated_at = ?, attempts = attempts + 1
         WHERE id = ? AND status = 'queued'`,
      )
      .bind(now, now, id)
      .run();
    return changesOf(result) > 0;
  }

  async complete(
    id: string,
    targetPostId: string,
    targetRevisionId: string,
    providerId: string | null,
    modelId: string | null,
  ): Promise<void> {
    const now = isoNow();
    await this.db
      .prepare(
        `UPDATE translation_jobs
         SET status = 'completed', target_post_id = ?, target_revision_id = ?,
             provider_id = COALESCE(?, provider_id), model_id = COALESCE(?, model_id),
             error_code = NULL, error_message = NULL, finished_at = ?, updated_at = ?
         WHERE id = ? AND status = 'running'`,
      )
      .bind(targetPostId, targetRevisionId, providerId, modelId, now, now, id)
      .run();
  }

  async fail(id: string, code: string, message: string): Promise<void> {
    const now = isoNow();
    await this.db
      .prepare(
        `UPDATE translation_jobs
         SET status = 'failed', error_code = ?, error_message = ?, finished_at = ?, updated_at = ?
         WHERE id = ? AND status = 'running'`,
      )
      .bind(code, message.slice(0, 1000), now, now, id)
      .run();
  }
}
