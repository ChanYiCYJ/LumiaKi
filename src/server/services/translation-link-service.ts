import type { PostRecord } from '@/server/db/post-repository';
import { PostRepository } from '@/server/db/post-repository';
import type { AttachPostTranslationFailure } from '@/server/db/post-repository';
import type { PageRecordDb } from '@/server/db/page-repository';
import { PageRepository } from '@/server/db/page-repository';
import type { AttachPageTranslationFailure } from '@/server/db/page-repository';
import { AppError } from '@/server/http/errors';

type Env = Cloudflare.Env;

export interface AttachedPostTranslation {
  source: PostRecord;
  target: PostRecord;
  groupId: string;
  previousGroupId: string;
  attached: boolean;
}

export interface AttachedPageTranslation {
  source: PageRecordDb;
  target: PageRecordDb;
  groupId: string;
  previousGroupId: string;
  attached: boolean;
}

const FAILURE_MESSAGES: Record<AttachPostTranslationFailure | AttachPageTranslationFailure, { status: number; code: string; message: string }> = {
  source_not_found: { status: 404, code: 'TRANSLATION_SOURCE_NOT_FOUND', message: '当前文档不存在，无法关联译文。' },
  target_not_found: { status: 404, code: 'TRANSLATION_TARGET_NOT_FOUND', message: '要关联的译文不存在。' },
  self: { status: 400, code: 'TRANSLATION_ATTACH_SELF', message: '不能将文档关联到自身。' },
  same_locale: { status: 400, code: 'TRANSLATION_ATTACH_SAME_LOCALE', message: '目标文档与当前文档语言相同，不能作为其他语言译文关联。' },
  target_linked: { status: 409, code: 'TRANSLATION_ATTACH_TARGET_LINKED', message: '只能关联未加入其他翻译组的独立文档；该文档的翻译组已有其他成员。' },
  locale_occupied: { status: 409, code: 'TRANSLATION_ATTACH_LOCALE_OCCUPIED', message: '当前翻译组已存在该语言的译文，无法重复关联。' },
  conflict: { status: 409, code: 'TRANSLATION_ATTACH_CONFLICT', message: '关联冲突，请刷新后重试。' },
};

function throwFailure(reason: AttachPostTranslationFailure | AttachPageTranslationFailure): never {
  const failure = FAILURE_MESSAGES[reason];
  throw new AppError(failure.status, failure.code, failure.message);
}

export async function attachPostTranslation(
  env: Env,
  sourceId: string,
  targetId: string,
): Promise<AttachedPostTranslation> {
  const result = await new PostRepository(env.DB).attachTranslation(sourceId, targetId);
  if (!result.ok) throwFailure(result.reason);
  return result;
}

export async function attachPageTranslation(
  env: Env,
  sourceId: string,
  targetId: string,
): Promise<AttachedPageTranslation> {
  const result = await new PageRepository(env.DB).attachTranslation(sourceId, targetId);
  if (!result.ok) throwFailure(result.reason);
  return result;
}
