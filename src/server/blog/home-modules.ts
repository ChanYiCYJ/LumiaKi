import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import type { PageRenderModel } from '@/lib/page-schema';
import { PageRepository } from '@/server/db/page-repository';
import { pageSchemaToRenderModel } from '@/server/services/page-render';
import { DEFAULT_LOCALE, type Locale } from '@/i18n/config';

/**
 * Homepage content modules live in the existing pages table under a reserved
 * slug. Global site chrome stays in site_settings; module content remains a
 * normal Haklex-backed page revision with draft/published semantics.
 */
export const HOME_MODULES_SLUG = 'home-modules';

export async function getHomeModules(
  env: { DB: D1Database },
  options: { studioDraft?: boolean; locale?: Locale } = {},
): Promise<PageRenderModel | null> {
  const repo = new PageRepository(env.DB);
  const locale = options.locale ?? DEFAULT_LOCALE;
  const load = (target: Locale) =>
    options.studioDraft
      ? repo.getCurrentBySlug(HOME_MODULES_SLUG, target)
      : repo.getPublishedBySlug(HOME_MODULES_SLUG, target);
  let page = await load(locale);
  if (!page && locale !== DEFAULT_LOCALE) {
    // Homepage modules fall back to the default-locale page until a localized
    // home-modules revision is created in Studio.
    page = await load(DEFAULT_LOCALE);
  }
  if (!page) return null;
  try {
    return await pageSchemaToRenderModel(page.schema, getDocumentCodec());
  } catch (error) {
    console.error('[home-modules] failed to render page', {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
