import type { SerializedEditorState } from 'lexical';
import type { DocumentCodecPort } from '@/ai/types/tool';
import { pageSchemaDocumentSchema } from '@/ai/generators/schema-generator';
import type { PageRenderModel, PageRenderSection } from '@/lib/page-schema';

/**
 * Converts a stored page schema into a render model whose richText sections
 * carry Lexical JSON. The conversion uses Haklex's LiteXML codec once on the
 * server; PageSchemaRenderer and RichRenderer never need to parse XML in the
 * browser.
 */
export async function pageSchemaToRenderModel(
  schema: unknown,
  codec: DocumentCodecPort,
): Promise<PageRenderModel> {
  const parsed = pageSchemaDocumentSchema.parse(schema);
  const sections: PageRenderSection[] = [];
  for (const section of parsed.sections) {
    if (section.type === 'richText') {
      const lexicalState = (await codec.litexmlToLexical(section.litexml)) as SerializedEditorState;
      sections.push({
        type: 'richText',
        ...(section.title ? { title: section.title } : {}),
        ...(section.moduleType ? { moduleType: section.moduleType } : {}),
        ...(section.background ? { background: section.background } : {}),
        ...(section.backgroundImage ? { backgroundImage: section.backgroundImage } : {}),
        ...(section.spacing ? { spacing: section.spacing } : {}),
        ...(section.width ? { width: section.width } : {}),
        ...(section.widthPercent !== undefined ? { widthPercent: section.widthPercent } : {}),
        ...(section.align ? { align: section.align } : {}),
        ...(section.visible !== undefined ? { visible: section.visible } : {}),
        lexicalState,
      });
    } else {
      sections.push(section);
    }
  }
  return {
    version: 1,
    title: parsed.title,
    ...(parsed.description ? { description: parsed.description } : {}),
    sections,
    ...(parsed.homeOrder ? { homeOrder: parsed.homeOrder } : {}),
    ...(parsed.homeHidden ? { homeHidden: parsed.homeHidden } : {}),
  };
}
