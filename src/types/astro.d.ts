import type { AuthContext } from '@/server/services/auth-service';
import type { PublicSiteConfig } from '@/server/services/public-site-config';
import type { Locale } from '@/i18n/config';

declare global {
  namespace App {
    interface Locals {
      requestId: string;
      auth: AuthContext | null;
      /** Resolved public locale for this request (defaults to zh-CN). */
      locale: Locale;
      /** Canonical pathname without locale prefix for public routes. */
      canonicalPath?: string;
      /** Loaded once per public page request from D1 site_settings. */
      siteConfig?: PublicSiteConfig;
    }
  }
}

export {};
