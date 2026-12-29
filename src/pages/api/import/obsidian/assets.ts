import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { BadRequestError } from '@/server/http/errors';
import { jsonResponse, withApi } from '@/server/http/api';
import { ApiTokenRepository } from '@/server/db/api-token-repository';
import { MediaRepository } from '@/server/db/media-repository';
import { UserRepository } from '@/server/db/user-repository';
import { requireApiToken } from '@/server/services/api-token-service';
import { MediaService } from '@/server/services/media-service';

/** 先上传附件，再在导入正文时用返回的媒体 URL 替换 Obsidian 嵌入语法。 */
export const POST: APIRoute = withApi(
  async (context) => {
    const env = getEnv();
    const actor = await requireApiToken(
      { tokens: new ApiTokenRepository(env.DB), users: new UserRepository(env.DB) },
      context.request,
      'assets:write',
    );

    let form: FormData;
    try {
      form = await context.request.formData();
    } catch {
      throw new BadRequestError('请求体必须是 multipart/form-data');
    }
    const file = form.get('file');
    if (!(file instanceof File)) throw new BadRequestError('缺少 file 字段');
    const rawPath = form.get('path');
    const path = typeof rawPath === 'string' ? rawPath.trim() : '';
    if (!path) throw new BadRequestError('缺少 path 字段（附件在 vault 内的相对路径）');
    if (path.length > 500) throw new BadRequestError('path 过长（最多 500 字符）');
    if (path.includes('..')) throw new BadRequestError('path 不能包含 ".."');

    const service = new MediaService(new MediaRepository(env.DB), env);
    const media = await service.upload({
      file,
      altText: path,
      uploadedBy: actor.user.id,
    });

    return jsonResponse(
      {
        path,
        mediaId: media.id,
        url: media.url,
        filename: media.filename,
        size: media.size,
      },
      context,
      { status: 201 },
    );
  },
  {
    auth: 'public',
    csrf: false,
    rateLimit: { scope: 'import:obsidian-assets', limit: 120, windowSeconds: 60 },
  },
);
