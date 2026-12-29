import type { PageRepository, PageRecordDb } from '../db/page-repository';
import type { DocumentCodecPort, PageRecord, PageSchemaDocument, PageServicePort } from '@/ai/types/tool';
import {
  createPageSchemaSpec,
  pageSchemaDocumentSchema,
} from '@/ai/generators/schema-generator';
import { BadRequestError } from '../http/errors';

export function pageToRecord(page: PageRecordDb): PageRecord {
  return {
    id: page.id,
    title: page.title,
    slug: page.slug,
    status: page.status,
    schema: page.schema,
    version: page.version,
    updatedAt: page.updatedAt,
  };
}

export class PageService implements PageServicePort {
  constructor(
    private readonly pages: PageRepository,
    private readonly documents: DocumentCodecPort,
  ) {}

  async getPageSchemaSpec(): Promise<ReturnType<typeof createPageSchemaSpec>> {
    return createPageSchemaSpec();
  }

  async getPage(id: string): Promise<PageRecord | null> {
    const page = await this.pages.getCurrentById(id);
    return page ? pageToRecord(page) : null;
  }

  async validateSchema(schema: unknown): Promise<PageSchemaDocument> {
    const parsed = pageSchemaDocumentSchema.safeParse(schema);
    if (!parsed.success) {
      throw new BadRequestError('页面 Schema 校验失败', parsed.error.issues);
    }
    for (const section of parsed.data.sections) {
      if (section.type === 'richText') {
        await this.documents.validateLitexml(section.litexml);
      }
    }
    return parsed.data;
  }

  async savePageDraft(input: {
    id?: string;
    title: string;
    schema: PageSchemaDocument;
    actorId: string;
  }): Promise<PageRecord> {
    const schema = await this.validateSchema(input.schema);
    const page = input.id
      ? await this.pages.createDraftRevision({
          pageId: input.id,
          title: input.title,
          schema,
          actorId: input.actorId || null,
        })
      : await this.pages.createDraft({
          authorId: input.actorId || null,
          title: input.title,
          schema,
        });
    if (!page) throw new BadRequestError('页面不存在');
    return pageToRecord(page);
  }

  async getPagePreview(
    id: string,
  ): Promise<{ pageId: string; previewPath: string; schema: PageSchemaDocument } | null> {
    const page = await this.pages.getCurrentById(id);
    if (!page) return null;
    return {
      pageId: page.id,
      previewPath: `/preview/pages/${page.id}`,
      schema: page.schema,
    };
  }

  async listAll(limit = 100) {
    return this.pages.listAll(limit);
  }

  async getCurrentPage(id: string): Promise<PageRecordDb | null> {
    return this.pages.getCurrentById(id);
  }

  async getPublicPageBySlug(slug: string): Promise<PageRecordDb | null> {
    return this.pages.getPublishedBySlug(slug);
  }

  async publishPageRow(id: string): Promise<PageRecordDb | null> {
    return this.pages.publish(id);
  }

  async publishPage(id: string): Promise<PageRecord | null> {
    const page = await this.pages.publish(id);
    return page ? pageToRecord(page) : null;
  }

  async listRevisions(id: string) {
    return this.pages.listRevisions(id);
  }
}
