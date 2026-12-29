import type { PageRepository, PageRecordDb } from '../db/page-repository';
import type {
  DocumentCodecPort,
  PageListSummary,
  PageRecord,
  PageSchemaDocument,
  PageServicePort,
} from '@/ai/types/tool';
import {
  createPageSchemaSpec,
  pageSchemaDocumentSchema,
  type PageSchemaDocument as StrictPageSchemaDocument,
} from '@/ai/generators/schema-generator';
import { BadRequestError } from '../http/errors';
import type { Locale } from '@/i18n/config';
import { resolvePageCreateSchema } from '../validation/page';
import { HOME_MODULES_SLUG } from '@/config/home-modules';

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

  async listPages(limit = 100): Promise<PageListSummary[]> {
    const pages = await this.pages.listAll(limit);
    return pages.map((page) => ({
      id: page.id,
      title: page.title,
      slug: page.slug,
      status: page.status,
      locale: page.locale,
      updatedAt: page.updatedAt,
    }));
  }

  async getPage(id: string): Promise<PageRecord | null> {
    const page = await this.pages.getCurrentById(id);
    return page ? pageToRecord(page) : null;
  }

  async validateSchema(
    schema: unknown,
    options: { allowEmptyHomePage?: boolean } = {},
  ): Promise<PageSchemaDocument> {
    let candidate = schema;
    let syntheticHomeOrder = false;
    if (
      options.allowEmptyHomePage &&
      schema &&
      typeof schema === 'object' &&
      !Array.isArray(schema)
    ) {
      const record = schema as Record<string, unknown>;
      const hasOrder = Array.isArray(record.homeOrder) && record.homeOrder.length > 0;
      if (Array.isArray(record.sections) && record.sections.length === 0 && !hasOrder) {
        // The runtime already falls back to the site's default homepage layout
        // when a page has no homeOrder. Give the schema a temporary order so
        // the shared "at least one module" rule treats those default
        // components as content, then restore the caller's original value.
        candidate = {
          ...record,
          homeOrder: [{ id: 'profile', afterSection: 0 }],
        };
        syntheticHomeOrder = true;
      }
    }
    const parsed = pageSchemaDocumentSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new BadRequestError('页面 Schema 校验失败', parsed.error.issues);
    }
    const data = parsed.data;
    if (syntheticHomeOrder) {
      const originalOrder = (schema as { homeOrder?: unknown }).homeOrder;
      if (originalOrder === undefined) {
        delete data.homeOrder;
      } else if (Array.isArray(originalOrder)) {
        data.homeOrder = [];
      }
    }
    for (const section of data.sections) {
      if (section.type === 'richText') {
        await this.documents.validateLitexml(section.litexml);
      }
    }
    return data;
  }

  async savePageDraft(input: {
    id?: string;
    title: string;
    slug?: string;
    locale?: Locale;
    schema: PageSchemaDocument;
    actorId: string;
  }): Promise<PageRecord> {
    const current = input.id ? await this.pages.getCurrentById(input.id) : null;
    const pageSlug = current?.slug ?? (input.id ? undefined : input.slug);
    const isHomepage = pageSlug === HOME_MODULES_SLUG;
    const schema = await this.validateSchema(input.schema, {
      allowEmptyHomePage: isHomepage,
    });
    if (schema.sections.length === 0) {
      // Only the homepage may drop every schema section: its fixed default
      // blocks still render as components. Other pages keep at least one.
      if (!isHomepage) {
        throw new BadRequestError('页面至少保留一个模块');
      }
    }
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

  async createPage(input: {
    title: string;
    slug?: string;
    locale?: Locale;
    template?: 'article' | 'guide' | 'about';
    schema?: PageSchemaDocument;
    actorId: string;
  }): Promise<PageRecord> {
    return this.savePageDraft({
      title: input.title,
      ...(input.slug ? { slug: input.slug } : {}),
      ...(input.locale ? { locale: input.locale } : {}),
      schema: resolvePageCreateSchema({
        title: input.title,
        ...(input.locale ? { locale: input.locale } : {}),
        ...(input.template ? { template: input.template } : {}),
        ...(input.schema
          ? { schema: input.schema as unknown as StrictPageSchemaDocument }
          : {}),
      }),
      actorId: input.actorId,
    });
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
    const groupId = source.translationGroupId ?? source.id;
    const origin =
      source.id === groupId ? source : await this.pages.getPublishedById(groupId);
    const fallbackPage = origin ?? source;
    if (fallbackPage.id !== source.id && fallbackPage.slug !== slug) {
      return {
        page: fallbackPage,
        fallbackLocale: fallbackPage.locale,
        redirectSlug: fallbackPage.slug,
        translations: await this.getPublishedTranslationsForPage(fallbackPage.id),
      };
    }
    return {
      page: fallbackPage,
      fallbackLocale: fallbackPage.locale !== requestedLocale ? fallbackPage.locale : null,
      redirectSlug: null,
      translations: await this.getPublishedTranslationsForPage(fallbackPage.id),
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

  async setPageSlug(id: string, slug: string): Promise<PageRecord | null> {
    const page = await this.updatePageSlug(id, slug);
    return page ? pageToRecord(page) : null;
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
