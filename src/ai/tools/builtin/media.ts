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

export function createMediaTools(): ToolDefinition[] {
  return [searchMedia, getMediaInfo];
}
