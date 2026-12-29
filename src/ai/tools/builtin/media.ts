import { z } from 'zod';
import type { ToolDefinition } from '../../types/tool';
import { defineTool, errorResult, okResult } from '../tool-interface';
import { safeJson } from './shared';

const searchMedia = defineTool({
  name: 'search_media',
  label: '搜索媒体',
  description:
    'Search uploaded media by filename, original filename, alt text, description, category or tags. Optionally filter by kind (image/video/audio/document). Returns media ids, URLs, MIME types, dimensions and metadata. Read-only.',
  pluginId: 'media',
  inputSchema: z
    .object({
      query: z.string().trim().max(200).optional(),
      kind: z.enum(['image', 'video', 'audio', 'document']).optional(),
      limit: z.number().int().min(1).max(30).default(10),
    })
    .strict(),
  risk: 'read',
  permissions: ['media:read'],
  ui: { type: 'media-list', title: 'Media' },
  execute: async (input, ctx) => {
    const media = await ctx.services.media.searchMedia(input);
    return okResult(safeJson({ media, count: media.length }), { media });
  },
});

const getMediaInfo = defineTool({
  name: 'get_media_info',
  label: '读取媒体信息',
  description: 'Read metadata for one uploaded media asset by id. Read-only.',
  pluginId: 'media',
  inputSchema: z.object({ mediaId: z.string().trim().min(1).max(80) }).strict(),
  risk: 'read',
  permissions: ['media:read'],
  ui: { type: 'media-list', title: 'Media details' },
  execute: async (input, ctx) => {
    const media = await ctx.services.media.getMedia(input.mediaId);
    if (!media) return errorResult('MEDIA_NOT_FOUND', `媒体不存在: ${input.mediaId}`);
    return okResult(safeJson(media), media);
  },
});

const updateMediaMetadata = defineTool({
  name: 'update_media_metadata',
  label: '修改媒体信息',
  description:
    'Update metadata for an uploaded media asset: filename, altText, description, category or tags. Read-only image bytes are not changed.',
  pluginId: 'media',
  inputSchema: z
    .object({
      mediaId: z.string().trim().min(1).max(80),
      filename: z.string().trim().min(1).max(200).optional(),
      altText: z.string().trim().max(500).nullable().optional(),
      description: z.string().trim().max(2_000).nullable().optional(),
      category: z.string().trim().max(40).optional(),
      tags: z.array(z.string().trim().min(1).max(24)).max(12).optional(),
    })
    .strict()
    .refine(
      (value) =>
        value.filename !== undefined ||
        value.altText !== undefined ||
        value.description !== undefined ||
        value.category !== undefined ||
        value.tags !== undefined,
      { message: '至少提供一个要更新的字段' },
    ),
  risk: 'draft_write',
  permissions: ['media:read', 'media:write'],
  ui: { type: 'media-list', title: 'Updated media' },
  execute: async (input, ctx) => {
    const { mediaId, ...patch } = input;
    const media = await ctx.services.media.updateMediaMetadata(mediaId, patch);
    if (!media) return errorResult('MEDIA_NOT_FOUND', `媒体不存在: ${mediaId}`);
    return okResult(safeJson(media), media);
  },
});

const deleteMedia = defineTool({
  name: 'delete_media',
  label: '删除媒体',
  description:
    'Delete a media asset from D1 and R2. HIGH RISK: requires explicit human approval and admin scope. Fails if the asset is still referenced unless force is true.',
  pluginId: 'media',
  inputSchema: z
    .object({
      mediaId: z.string().trim().min(1).max(80),
      force: z.boolean().optional(),
    })
    .strict(),
  risk: 'high_risk',
  permissions: ['media:read', 'media:write', 'admin:manage'],
  ui: { type: 'media-list', title: 'Deleted media' },
  execute: async (input, ctx) => {
    const existing = await ctx.services.media.getMedia(input.mediaId);
    if (!existing) return errorResult('MEDIA_NOT_FOUND', `媒体不存在: ${input.mediaId}`);
    const deleted = await ctx.services.media.deleteMediaChecked(
      input.mediaId,
      input.force !== undefined ? { force: input.force } : undefined,
    );
    if (!deleted) return errorResult('MEDIA_DELETE_FAILED', `无法删除媒体: ${input.mediaId}`);
    return okResult(`Deleted media "${existing.filename}" (id=${existing.id}).`, {
      deleted: true,
      id: existing.id,
    });
  },
});

export function createMediaTools(): ToolDefinition[] {
  return [searchMedia, getMediaInfo, updateMediaMetadata, deleteMedia];
}
