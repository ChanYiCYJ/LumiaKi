import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAuth } from '@/server/http/api';
import { ForbiddenError } from '@/server/http/errors';
import { PageRepository } from '@/server/db/page-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { PageService } from '@/server/services/page-service';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { pageSchemaDocumentSchema } from '@/ai/generators/schema-generator';
import { recordAudit } from '@/server/services/audit-helper';

const schema = z
  .object({
    title: z.string().trim().min(1).max(160),
    schema: pageSchemaDocumentSchema.optional(),
  })
  .strict();

function defaultSchema(title: string) {
  return pageSchemaDocumentSchema.parse({
    version: 1,
    title,
    sections: [
      {
        type: 'richText',
        title,
        litexml: '<doc><p></p></doc>',
      },
    ],
  });
}

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const service = new PageService(new PageRepository(env.DB), getDocumentCodec());
    const pages = await service.listAll(100);
    if (auth.user.role === 'viewer') {
      return jsonResponse(
        { pages: pages.filter((page) => page.status === 'published') },
        context,
      );
    }
    return jsonResponse({ pages }, context);
  },
  { auth: 'required', csrf: false },
);

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能创建页面');
    const env = getEnv();
    const input = await parseJsonBody(context.request, schema);
    const repo = new PageRepository(env.DB);
    const pageService = new PageService(repo, getDocumentCodec());
    // PageRepository.createDraft accepts a slug, but PageService intentionally
    // controls validation; if a custom slug is supplied, create first then keep
    // generated slug for now. Custom page slugs are an admin-facing concern.
    const page = await pageService.savePageDraft({
      title: input.title,
      schema: input.schema ?? defaultSchema(input.title),
      actorId: auth.user.id,
    });
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'page.create_draft',
      resourceType: 'page',
      resourceId: page.id,
      metadata: { version: page.version, title: page.title },
    });
    return jsonResponse({ page }, context, { status: 201 });
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'pages:write', limit: 60, windowSeconds: 60 },
  },
);
