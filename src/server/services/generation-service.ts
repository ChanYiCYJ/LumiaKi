import type { GenerationRecord, GenerationRepository } from '../db/generation-repository';
import type { ContentService } from './content-service';
import type { PageService } from './page-service';
import { BadRequestError, ConflictError, NotFoundError } from '../http/errors';
import { pageSchemaDocumentSchema } from '@/ai/generators/schema-generator';

export class GenerationService {
  constructor(
    private readonly generations: GenerationRepository,
    private readonly content: ContentService,
    private readonly pages: PageService,
  ) {}

  async createDraft(input: {
    kind: 'article' | 'page' | 'site-config' | 'document-edit';
    title: string;
    lexicalState?: unknown;
    litexml?: string | null;
    markdown?: string | null;
    schema?: unknown;
    metadata: Record<string, unknown>;
    createdBy: string | null;
    providerId?: string | null;
    modelId?: string | null;
  }): Promise<GenerationRecord> {
    return this.generations.create({
      kind: input.kind,
      title: input.title,
      status: 'draft',
      lexicalState: input.lexicalState,
      litexml: input.litexml ?? null,
      markdown: input.markdown ?? null,
      schema: input.schema,
      metadata: input.metadata,
      createdBy: input.createdBy,
      providerId: input.providerId ?? null,
      modelId: input.modelId ?? null,
    });
  }

  async getDraft(id: string): Promise<GenerationRecord | null> {
    return this.generations.getById(id);
  }

  async list(userId: string, limit = 50): Promise<GenerationRecord[]> {
    return this.generations.listByUser({ userId, limit });
  }

  async apply(input: {
    id: string;
    actorId: string;
  }): Promise<{ generation: GenerationRecord; targetType: string; targetId: string }> {
    const generation = await this.generations.getById(input.id);
    if (!generation) throw new NotFoundError('生成草稿不存在');
    if (generation.status !== 'draft') {
      throw new ConflictError(`生成草稿当前状态为 ${generation.status}，不能再次应用`);
    }
    if (generation.kind === 'article') {
      if (!generation.litexml || !generation.markdown || generation.lexicalState === null) {
        throw new BadRequestError('文章生成草稿缺少 Lexical/LiteXML/Markdown 内容');
      }
      const post = await this.content.createPostDraft({
        title: generation.title,
        document: {
          lexicalState: generation.lexicalState,
          litexml: generation.litexml,
          markdown: generation.markdown,
        },
        metadata: {
          generationId: generation.id,
          aiGenerated: true,
        },
        actorId: input.actorId,
      });
      const updated = await this.generations.updateStatus({
        id: generation.id,
        status: 'applied',
        targetType: 'post',
        targetId: post.id,
        appliedBy: input.actorId,
      });
      if (!updated) throw new BadRequestError('无法更新生成草稿状态');
      return { generation: updated, targetType: 'post', targetId: post.id };
    }
    if (generation.kind === 'page') {
      const parsed = pageSchemaDocumentSchema.safeParse(generation.schema);
      if (!parsed.success) throw new BadRequestError('页面生成草稿的 Schema 不合法', parsed.error.issues);
      const page = await this.pages.savePageDraft({
        title: generation.title,
        schema: parsed.data,
        actorId: input.actorId,
      });
      const updated = await this.generations.updateStatus({
        id: generation.id,
        status: 'applied',
        targetType: 'page',
        targetId: page.id,
        appliedBy: input.actorId,
      });
      if (!updated) throw new BadRequestError('无法更新生成草稿状态');
      return { generation: updated, targetType: 'page', targetId: page.id };
    }
    throw new BadRequestError('该类型的生成草稿不能通过此接口应用');
  }

  async discard(input: { id: string; actorId: string }): Promise<GenerationRecord> {
    const generation = await this.generations.getById(input.id);
    if (!generation) throw new NotFoundError('生成草稿不存在');
    if (generation.status !== 'draft') {
      throw new ConflictError(`生成草稿当前状态为 ${generation.status}，不能丢弃`);
    }
    const updated = await this.generations.updateStatus({
      id: generation.id,
      status: 'discarded',
      appliedBy: input.actorId,
    });
    if (!updated) throw new BadRequestError('无法丢弃生成草稿');
    return updated;
  }
}
