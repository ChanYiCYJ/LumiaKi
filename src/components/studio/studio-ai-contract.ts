import type { AdminSiteSettings } from '@/server/services/site-settings-service';
import type { PageSchema } from '@/lib/page-schema';

/**
 * Reserved contract for the future Lumiaki AI assistant inside Studio.
 *
 * The current Studio deliberately does not call a model or overwrite drafts.
 * A future adapter can reuse the existing `/api/ai/chat` Runtime and turn its
 * suggestions into these proposals; the administrator must confirm a proposal
 * before the same Settings/Pages APIs used by the manual UI are called.
 */
export type StudioAiProposal =
  | {
      id: string;
      kind: 'setting';
      field:
        | 'siteName'
        | 'description'
        | 'homeBio'
        | 'tagline'
        | 'footerNote'
        | 'logoUrl'
        | 'faviconUrl'
        | 'socialLinks'
        | 'navigation'
        | 'focus';
      summary: string;
      value: AdminSiteSettings[keyof AdminSiteSettings];
    }
  | {
      id: string;
      kind: 'module';
      summary: string;
      title: string;
      litexml: string;
      moduleType?: string;
    };

export interface StudioAiAdapter {
  propose(input: {
    prompt: string;
    settings: AdminSiteSettings;
    schema: PageSchema;
  }): Promise<StudioAiProposal[]>;
}

/**
 * Apply a setting proposal to an in-memory draft only. The caller still has to
 * show the preview, ask for confirmation, and save through the normal API.
 */
export function applyStudioAiSettingProposal(
  settings: AdminSiteSettings,
  proposal: Extract<StudioAiProposal, { kind: 'setting' }>,
): AdminSiteSettings {
  return { ...settings, [proposal.field]: proposal.value } as AdminSiteSettings;
}
