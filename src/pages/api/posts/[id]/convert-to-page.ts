import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, requireAdmin } from '@/server/http/api';
import { NotFoundError } from '@/server/http/errors';
import { PostRepository } from '@/server/db/post-repository';
import { PageRepository } from '@/server/db/page-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { recordAudit } from '@/server/services/audit-helper';
import { PostPageConversionService } from '@/server/services/post-page-conversion-service';

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAdmin(rawAuth);
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const env = getEnv();
    const service = new PostPageConversionService(
      new PostRepository(env.DB),
      new PageRepository(env.DB),
      getDocumentCodec(),
    );
    const page = await service.convert(id, auth.user.id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'post.convert_to_page',
      resourceType: 'post',
      resourceId: id,
      metadata: {
        pageId: page.id,
        pageSlug: page.slug,
        pageTitle: page.title,
        version: page.version,
      },
    });
    return jsonResponse(
      {
        page,
        studioPath: `/admin/studio?page=${encodeURIComponent(page.id)}`,
      },
      context,
      { status: 201 },
    );
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'post:convert_to_page', limit: 20, windowSeconds: 60 },
  },
);
