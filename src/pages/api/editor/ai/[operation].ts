import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAuth } from '@/server/http/api';
import { BadRequestError } from '@/server/http/errors';
import { ProviderRepository } from '@/server/db/provider-repository';
import { ProviderService } from '@/server/services/provider-service';
import { EditorAiTransformer, type EditorAiOperation } from '@/server/services/editor-ai-transformer';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { AuditRepository } from '@/server/db/audit-repository';
import { recordAudit } from '@/server/services/audit-helper';

const OPERATIONS = new Set(['rewrite', 'continue', 'summarize', 'expand']);

const schema = z.object({
  litexml: z.string().trim().min(1).max(120_000),
  instruction: z.string().trim().max(2_000).optional(),
  tone: z.string().trim().max(80).optional(),
  selection: z
    .object({
      text: z.string().max(20_000),
      anchorBlockId: z.string().max(80).optional(),
      focusBlockId: z.string().max(80).optional(),
      anchorOffset: z.number().int().min(0).optional(),
      focusOffset: z.number().int().min(0).optional(),
    })
    .strict()
    .optional(),
  providerId: z.string().trim().min(1).max(80).optional(),
  modelId: z.string().trim().min(1).max(160).optional(),
});

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const operation = context.params.operation;
    if (!operation || !OPERATIONS.has(operation)) {
      throw new BadRequestError(`不支持的编辑操作: ${String(operation)}`);
    }
    const input = await parseJsonBody(context.request, schema);
    const env = getEnv();
    const providerService = new ProviderService(env, new ProviderRepository(env.DB));
    const gateway = await providerService.createGateway();
    const selection = {
      ...(input.providerId ? { providerId: input.providerId } : {}),
      ...(input.modelId ? { modelId: input.modelId } : {}),
    };
    const resolved = gateway.resolveModel(selection);
    const transformer = new EditorAiTransformer(gateway, getDocumentCodec(), selection);
    const result = await transformer.transform({
      operation: operation as EditorAiOperation,
      litexml: input.litexml,
      ...(input.instruction ? { instruction: input.instruction } : {}),
      ...(input.tone ? { tone: input.tone } : {}),
      ...(input.selection ? { selection: input.selection } : {}),
    });
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: `editor.ai.${operation}`,
      resourceType: 'model',
      resourceId: resolved.model.id,
      metadata: {
        providerId: resolved.provider.id,
        blockId: result.blockId ?? null,
        litexmlChars: result.litexml.length,
      },
    });
    return jsonResponse(
      {
        operation,
        litexml: result.litexml,
        ...(result.blockId ? { blockId: result.blockId } : {}),
        warnings: result.warnings,
        usage: result.usage,
        providerId: resolved.provider.id,
        modelId: resolved.model.id,
      },
      context,
    );
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'editor:transform', limit: 30, windowSeconds: 60 },
  },
);
