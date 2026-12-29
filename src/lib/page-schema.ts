import type { SerializedEditorState } from 'lexical';
import type { z } from 'zod';
import type { pageSchemaDocumentSchema } from '@/ai/generators/schema-generator';

export type PageSchema = z.infer<typeof pageSchemaDocumentSchema>;
export type PageSchemaSection = PageSchema['sections'][number];

export type PageRenderSection =
  | Exclude<PageSchemaSection, { type: 'richText' }>
  | {
      type: 'richText';
      title?: string;
      lexicalState: SerializedEditorState;
    };

export interface PageRenderModel {
  version: 1;
  title: string;
  description?: string;
  sections: PageRenderSection[];
}

/**
 * Last-line URL guard for view components. The schema already rejects unsafe
 * values server-side; this protects against hand-crafted/migrated data too.
 */
export function safePageHref(value: string | undefined | null): string {
  const href = (value ?? '').trim();
  if (!href) return '#';
  if (href.startsWith('#') || (href.startsWith('/') && !href.startsWith('//'))) return href;
  try {
    const url = new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:' ? href : '#';
  } catch {
    return '#';
  }
}
