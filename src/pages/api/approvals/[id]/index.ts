import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAuth } from '@/server/http/api';
import { BadRequestError } from '@/server/http/errors';
import { ApprovalRepository } from '@/server/db/approval-repository';
import { ApprovalService } from '@/server/services/approval-service';
import { AuditRepository } from '@/server/db/audit-repository';

const schema = z.object({ decision: z.enum(['approved', 'rejected']) }).strict();

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new BadRequestError('缺少审批 id');
    const input = await parseJsonBody(context.request, schema);
    const service = new ApprovalService(new ApprovalRepository(env.DB), new AuditRepository(env.DB));
    const approval = await service.decide({
      id,
      decision: input.decision,
      userId: auth.user.id,
      userRole: auth.user.role,
    });
    return jsonResponse({ approval }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'approvals:decide', limit: 60, windowSeconds: 60 },
  },
);
