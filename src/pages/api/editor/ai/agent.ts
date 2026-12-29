import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, parseJsonBody, requireAuth } from '@/server/http/api';
import { ProviderRepository } from '@/server/db/provider-repository';
import { ProviderService } from '@/server/services/provider-service';
import { AuditRepository } from '@/server/db/audit-repository';
import { recordAudit } from '@/server/services/audit-helper';
import {
  decodeEditorModelRef,
  editorMessagesToGateway,
  editorProxyBodySchema,
  streamEditorCompletion,
} from '@/server/services/editor-proxy';

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const body = await parseJsonBody(context.request, editorProxyBodySchema);
    const selection = decodeEditorModelRef(body.model);
    const providerService = new ProviderService(env, new ProviderRepository(env.DB));
    const gateway = await providerService.createGateway();
    const resolved = gateway.resolveModel(selection);
    const messages = editorMessagesToGateway(body.messages);
    const tools = body.tools?.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    }));

    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'editor.ai.agent.turn',
      resourceType: 'model',
      resourceId: resolved.model.id,
      metadata: {
        providerId: resolved.provider.id,
        messageCount: messages.length,
        toolCount: tools?.length ?? 0,
      },
    });

    return streamEditorCompletion({
      gateway,
      resolved,
      messages,
      ...(tools ? { tools } : {}),
      signal: context.request.signal,
      requestId: context.locals.requestId,
    });
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'editor:ai', limit: 60, windowSeconds: 60 },
  },
);
