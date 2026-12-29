import type { PageRepository, PageRecordDb } from '../db/page-repository';
import type { DocumentCodecPort, PageRecord, PageSchemaDocument, PageServicePort } from '@/ai/types/tool';
import {
  createPageSchemaSpec,
  pageSchemaDocumentSchema,
} from '@/ai/generators/schema-generator';
import { BadRequestError } from '../http/errors';
import type { Locale } from '@/i18n/config';

export function pageToRecord(page: PageRecordDb): PageRecord {
  return {
    id: page.id,
    title: page.title,
    slug: page.slug,
    locale: page.locale,
    translationGroupId: page.translationGroupId,
    status: page.status,
    schema: page.schema,
    version: page.version,
    updatedAt: page.updatedAt,
  };
}

export function pageToDetail(page: PageRecordDb) {
  return {
    ...pageToRecord(page),
    hasUnpublishedChanges: page.hasUnpublishedChanges,
    revisionId: page.revisionId,
    currentRevisionId: page.currentRevisionId,
    publishedRevisionId: page.publishedRevisionId,
    publishedAt: page.publishedAt,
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
    slug?: string;
    locale?: Locale;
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
          ...(input.slug ? { slug: input.slug } : {}),
          ...(input.locale ? { locale: input.locale } : {}),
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

  async getPublicPageBySlug(slug: string, locale?: Locale): Promise<PageRecordDb | null> {
    return this.pages.getPublishedBySlug(slug, locale);
  }

  async getPublishedTranslationsForPage(
    pageId: string,
  ): Promise<Array<{ locale: Locale; slug: string; updatedAt: string }>> {
    try {
      return await this.pages.getPublishedTranslationsForPage(pageId);
    } catch (error) {
      console.error('[pages] published translations', error);
      return [];
    }
  }

  /**
   * Resolves a public page without hiding published content when the
   * requested locale has no translation: exact locale first, then redirect to
   * a published translation under another slug, then source-language fallback.
   */
  async resolvePublishedPage(
    slug: string,
    requestedLocale: Locale,
  ): Promise<{
    page: PageRecordDb;
    fallbackLocale: Locale | null;
    redirectSlug: string | null;
    translations: Array<{ locale: Locale; slug: string; updatedAt: string }>;
  } | null> {
    const exact = await this.pages.getPublishedBySlug(slug, requestedLocale);
    if (exact) {
      return {
        page: exact,
        fallbackLocale: null,
        redirectSlug: null,
        translations: await this.getPublishedTranslationsForPage(exact.id),
      };
    }
    const source = await this.pages.getPublishedBySlugAnyLocale(slug, requestedLocale);
    if (!source) return null;
    const target = await this.pages.getPublishedByGroupAndLocale(
      source.translationGroupId ?? source.id,
      requestedLocale,
    );
    if (target && target.id !== source.id) {
      return {
        page: target,
        fallbackLocale: null,
        redirectSlug: target.slug,
        translations: await this.getPublishedTranslationsForPage(target.id),
      };
    }
    return {
      page: source,
      fallbackLocale: source.locale,
      redirectSlug: null,
      translations: await this.getPublishedTranslationsForPage(source.id),
    };
  }

  async createPageTranslation(
    sourceId: string,
    targetLocale: Locale,
    actorId: string | null,
  ): Promise<{ record: PageRecordDb; created: boolean } | null> {
    return this.pages.createTranslation(sourceId, targetLocale, actorId);
  }

  async listPageTranslations(translationGroupId: string) {
    return this.pages.listGroupTranslations(translationGroupId);
  }

  async publishPageRow(id: string): Promise<PageRecordDb | null> {
    return this.pages.publish(id);
  }

  async updatePageSlug(id: string, slug: string): Promise<PageRecordDb | null> {
    return this.pages.updateSlug(id, slug);
  }

  async deletePage(id: string): Promise<boolean> {
    return this.pages.delete(id);
  }

  async publishPage(id: string): Promise<PageRecord | null> {
    const page = await this.pages.publish(id);
    return page ? pageToRecord(page) : null;
  }

  async listRevisions(id: string) {
    return this.pages.listRevisions(id);
  }
}
