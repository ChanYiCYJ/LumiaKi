import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, requireAuth } from '@/server/http/api';
import { ApprovalRepository } from '@/server/db/approval-repository';
import { ApprovalService } from '@/server/services/approval-service';
import { AuditRepository } from '@/server/db/audit-repository';
import { z } from 'zod';
import { BadRequestError } from '@/server/http/errors';

const querySchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'expired']).default('pending'),
});

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const service = new ApprovalService(new ApprovalRepository(env.DB), new AuditRepository(env.DB));
    const parsed = querySchema.safeParse({
      status: context.url.searchParams.get('status') ?? undefined,
    });
    if (!parsed.success) throw new BadRequestError('审批状态参数不合法');
    const approvals = await service.listForUser(auth.user.id, parsed.data.status);
    return jsonResponse({ approvals }, context);
  },
  { auth: 'required', csrf: false },
);
