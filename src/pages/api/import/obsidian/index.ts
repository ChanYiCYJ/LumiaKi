import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { AppError, BadRequestError } from '@/server/http/errors';
import { jsonResponse, parseJsonBody, withApi } from '@/server/http/api';
import { ApiTokenRepository } from '@/server/db/api-token-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { ContentImportRepository } from '@/server/db/content-import-repository';
import { PostRepository } from '@/server/db/post-repository';
import { UserRepository } from '@/server/db/user-repository';
import { requireApiToken } from '@/server/services/api-token-service';
import { recordAudit } from '@/server/services/audit-helper';
import { ContentService } from '@/server/services/content-service';
import { ObsidianImportService } from '@/server/services/obsidian-import-service';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';

// Markdown 转换是纯 CPU 工作，Workers 的 CPU 预算比 Node 紧，单篇限制在 2MB。
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const obsidianImportSchema = z
  .object({
    vault: z.string().trim().max(80).optional(),
    path: z.string().trim().min(1).max(500),
    markdown: z.string().min(1).max(1_000_000),
    mtime: z.string().trim().max(40).optional(),
    assets: z.record(z.string().max(500), z.string().max(2_000)).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    slug: z.string().trim().max(80).optional(),
    category: z.string().trim().max(80).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  })
  .strict();

export const POST: APIRoute = withApi(
  async (context) => {
    const env = getEnv();
    const actor = await requireApiToken(
      { tokens: new ApiTokenRepository(env.DB), users: new UserRepository(env.DB) },
      context.request,
      'posts:write',
    );

    const declaredLength = Number(context.request.headers.get('content-length') ?? 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      throw new AppError(413, 'PAYLOAD_TOO_LARGE', '单篇导入请求不能超过 2MB，请拆分文件');
    }

    const input = await parseJsonBody(context.request, obsidianImportSchema);
    if (input.markdown.length > MAX_BODY_BYTES) {
      throw new AppError(413, 'PAYLOAD_TOO_LARGE', '单篇 Markdown 不能超过 2MB，请拆分文件');
    }
    for (const assetPath of Object.keys(input.assets ?? {})) {
      if (assetPath.includes('..')) throw new BadRequestError('assets 路径不能包含 ".."');
    }

    const service = new ObsidianImportService(
      new ContentService(new PostRepository(env.DB)),
      new ContentImportRepository(env.DB),
      getDocumentCodec(),
    );
    const result = await service.importDocument({ ...input, actorId: actor.user.id });

    if (result.action === 'created' && result.post) {
      await recordAudit(new AuditRepository(env.DB), {
        requestId: context.locals.requestId,
        actorId: actor.user.id,
        action: 'import.obsidian.create',
        resourceType: 'post',
        resourceId: result.post.id,
        metadata: {
          path: input.path,
          ...(input.vault ? { vault: input.vault } : {}),
          tokenId: actor.tokenId,
          warnings: result.warnings.length,
        },
      });
    }

    return jsonResponse(result, context, { status: result.action === 'created' ? 201 : 200 });
  },
  {
    auth: 'public',
    csrf: false,
    rateLimit: { scope: 'import:obsidian', limit: 60, windowSeconds: 60 },
  },
);
