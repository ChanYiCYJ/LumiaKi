import type { ContentImportRepository } from '../db/content-import-repository';
import { BadRequestError } from '../http/errors';
import type { ContentService } from './content-service';
import { documentFromInput } from './document-input';
import {
  markdownToLexicalState,
  normalizeObsidianMarkdown,
  splitFrontmatter,
  stripLeadingHeading,
  type ImportWarning,
} from './markdown-import';
import { sha256Hex } from './crypto';
import type { DocumentCodecPort, PostDocumentRecord } from '@/ai/types/tool';

export const OBSIDIAN_IMPORT_SOURCE = 'obsidian';

export interface ObsidianImportInput {
  vault?: string;
  path: string;
  markdown: string;
  assets?: Record<string, string>;
  mtime?: string;
  title?: string;
  slug?: string;
  category?: string;
  tags?: string[];
  actorId: string;
}

export interface ObsidianImportResult {
  action: 'created' | 'skipped';
  reason?: 'unchanged' | 'already_imported';
  post?: PostDocumentRecord;
  warnings: ImportWarning[];
}

function textValue(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

function listValue(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    const items = value.map((item) => String(item).trim()).filter(Boolean);
    return items.length ? items : undefined;
  }
  const single = textValue(value);
  if (!single) return undefined;
  const items = single
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length ? items : undefined;
}

function firstHeading(body: string): string | undefined {
  for (const line of body.split('\n')) {
    const match = /^#[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
    if (match?.[1]?.trim()) return match[1].trim();
    if (line.trim()) return undefined;
  }
  return undefined;
}

function baseName(path: string): string {
  const name = path.split('/').pop() ?? path;
  return name.replace(/\.md$/i, '') || 'untitled';
}

export class ObsidianImportService {
  constructor(
    private readonly content: ContentService,
    private readonly imports: ContentImportRepository,
    private readonly codec: DocumentCodecPort,
  ) {}

  async importDocument(input: ObsidianImportInput): Promise<ObsidianImportResult> {
    const { data, body } = splitFrontmatter(input.markdown);
    const assets = input.assets ?? {};
    const externalId = input.vault ? `${input.vault}/${input.path}` : input.path;

    const checksum = await sha256Hex(
      JSON.stringify([
        input.markdown,
        Object.entries(assets).sort(([a], [b]) => a.localeCompare(b)),
        input.title ?? null,
        input.slug ?? null,
        input.category ?? null,
        input.tags ?? null,
      ]),
    );

    const existing = await this.imports.findByExternal(OBSIDIAN_IMPORT_SOURCE, externalId);
    if (existing) {
      const post = await this.content.getPost(existing.targetId);
      if (existing.checksum === checksum) {
        return { action: 'skipped', reason: 'unchanged', ...(post ? { post } : {}), warnings: [] };
      }
      return {
        action: 'skipped',
        reason: 'already_imported',
        ...(post ? { post } : {}),
        warnings: [
          {
            code: 'update_not_supported',
            message: '该文件此前已导入；当前版本只创建草稿，不会覆盖已有文章',
          },
        ],
      };
    }

    const title =
      input.title?.trim() ||
      textValue(data.title) ||
      firstHeading(body) ||
      baseName(input.path);
    const slug = input.slug?.trim() || textValue(data.slug);
    const category = input.category?.trim() || textValue(data.category) || listValue(data.categories)?.[0];
    const tags = input.tags ?? listValue(data.tags);
    const excerpt = textValue(data.description) ?? textValue(data.excerpt) ?? textValue(data.summary);
    const coverImage = textValue(data.cover) ?? textValue(data.image) ?? textValue(data.coverImage);

    const normalized = normalizeObsidianMarkdown(stripLeadingHeading(body, title), assets);
    let lexicalState: unknown;
    try {
      lexicalState = await markdownToLexicalState(normalized.markdown);
    } catch (error) {
      if (error instanceof BadRequestError) throw error;
      throw new BadRequestError(
        `Markdown 转换失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const document = await documentFromInput(this.codec, { lexicalState });
    const metadata: Record<string, unknown> = {};
    if (category) metadata.category = category;
    if (tags?.length) metadata.tags = tags.slice(0, 20);
    if (excerpt) metadata.excerpt = excerpt.slice(0, 1_000);
    if (coverImage) metadata.coverImage = coverImage.slice(0, 2_000);

    const post = await this.content.createPostDraft({
      title: title.slice(0, 200),
      ...(slug ? { slug: slug.slice(0, 80) } : {}),
      document,
      metadata,
      actorId: input.actorId,
    });

    await this.imports.record({
      source: OBSIDIAN_IMPORT_SOURCE,
      externalId,
      checksum,
      targetType: 'post',
      targetId: post.id,
      metadata: {
        path: input.path,
        ...(input.vault ? { vault: input.vault } : {}),
        ...(input.mtime ? { mtime: input.mtime } : {}),
      },
    });

    return { action: 'created', post, warnings: normalized.warnings };
  }
}
