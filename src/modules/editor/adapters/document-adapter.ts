import { createDefaultRegistry, deserializeFromXml, serializeToXml } from '@haklex/rich-litexml';
import { createHeadlessEditor } from '@lexical/headless';
import { $convertToMarkdownString, type ElementTransformer } from '@lexical/markdown';
import { allHeadlessNodes, allHeadlessTransformers } from '@haklex/rich-headless';
import { LumiaAudioHeadlessNode } from '../nodes/lumia-audio-headless';
import { registerLumiaLitexml } from './lumia-litexml';
import { DOMParser as LinkeDomDOMParser } from 'linkedom/worker';
import type { DocumentCodecPort } from '@/ai/types/tool';

/**
 * Workerd does not implement DOMParser. Haklex 0.76.1's package export map
 * selects its browser LiteXML entry inside the Worker bundle, and that entry's
 * HTML-to-LiteXML callback expects a global DOMParser. Install linkedom's
 * Worker-compatible DOMParser before any LiteXML parse; browsers are untouched
 * because they already have a native implementation. This keeps the server on
 * Haklex's own converter instead of reimplementing XML parsing.
 */
const domScope = globalThis as typeof globalThis & { DOMParser?: typeof DOMParser };
if (typeof domScope.DOMParser === 'undefined') {
  domScope.DOMParser = LinkeDomDOMParser as unknown as typeof DOMParser;
}

const LUMIA_AUDIO_TRANSFORMER: ElementTransformer = {
  dependencies: [],
  export: (node) => {
    if (node.getType() !== 'lumia-audio') return null;
    const json = node.exportJSON() as {
      src?: unknown;
      title?: unknown;
      caption?: unknown;
    };
    const src = typeof json.src === 'string' ? json.src.trim() : '';
    if (!src) return null;
    const title = typeof json.title === 'string' ? json.title.trim() : '';
    const caption = typeof json.caption === 'string' ? json.caption.trim() : '';
    const link = title ? `[${title}](${src})` : src;
    return caption ? `${link}\n\n> ${caption}` : link;
  },
  regExp: /$^/,
  replace: () => undefined,
  type: 'element',
};

const HEADLESS_MARKDOWN_TRANSFORMERS = [...allHeadlessTransformers, LUMIA_AUDIO_TRANSFORMER];
const LUMIA_HEADLESS_NODES = [...allHeadlessNodes, LumiaAudioHeadlessNode];

export class DocumentCodecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocumentCodecError';
  }
}

/**
 * Normalizes model-authored XML to the canonical Haklex <doc> wrapper. This
 * does not implement a second XML parser; the actual parsing/validation is
 * delegated to @haklex/rich-litexml.
 */
export function normalizeLiteXml(input: string): string {
  let text = input.trim();
  if (!text) throw new DocumentCodecError('LiteXML document is empty');
  const fence = text.match(/^```(?:xml|html)?\s*([\s\S]*?)```$/i);
  if (fence?.[1]) text = fence[1].trim();
  if (/^<doc(?:\s[^>]*)?>/i.test(text)) {
    const end = text.toLowerCase().lastIndexOf('</doc>');
    if (end < 0) throw new DocumentCodecError('LiteXML <doc> wrapper is not closed');
    return text.slice(0, end + 6);
  }
  if (/^<root(?:\s[^>]*)?>/i.test(text)) {
    const end = text.toLowerCase().lastIndexOf('</root>');
    if (end < 0) throw new DocumentCodecError('LiteXML <root> wrapper is not closed');
    return `<doc>${text.slice(text.indexOf('>') + 1, end)}</doc>`;
  }
  if (/^<[a-z][a-z0-9-]*/i.test(text)) {
    return `<doc>\n${text}\n</doc>`;
  }
  throw new DocumentCodecError('Input is not recognized as LiteXML');
}

/**
 * Server-side document codec built on Haklex's own packages:
 * - LiteXML ↔ Lexical JSON via @haklex/rich-litexml
 * - Lexical JSON → Markdown via @lexical/headless + @haklex/rich-headless
 *
 * It lives outside src/ai so the AI Core remains free of editor dependencies.
 */
export class HaklexDocumentCodec implements DocumentCodecPort {
  private readonly registry = (() => {
    const registry = createDefaultRegistry();
    registerLumiaLitexml(registry);
    return registry;
  })();

  async litexmlToLexical(litexml: string): Promise<unknown> {
    const normalized = normalizeLiteXml(litexml);
    try {
      return deserializeFromXml(normalized, this.registry);
    } catch (error) {
      throw new DocumentCodecError(
        `Invalid LiteXML: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async lexicalToLitexml(lexicalState: unknown): Promise<string> {
    if (!lexicalState || typeof lexicalState !== 'object') {
      throw new DocumentCodecError('Lexical state must be an object');
    }
    try {
      return serializeToXml(lexicalState as never, this.registry);
    } catch (error) {
      throw new DocumentCodecError(
        `Could not serialize Lexical state to LiteXML: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async lexicalToMarkdown(lexicalState: unknown): Promise<string> {
    if (!lexicalState || typeof lexicalState !== 'object') {
      throw new DocumentCodecError('Lexical state must be an object');
    }
    try {
      const serialized = JSON.stringify(lexicalState);
      const editor = createHeadlessEditor({ nodes: LUMIA_HEADLESS_NODES });
      editor.setEditorState(editor.parseEditorState(serialized));
      let markdown = '';
      editor.read(() => {
        markdown = $convertToMarkdownString(HEADLESS_MARKDOWN_TRANSFORMERS);
      });
      return markdown;
    } catch (error) {
      throw new DocumentCodecError(
        `Could not convert Lexical state to Markdown: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async validateLitexml(litexml: string): Promise<void> {
    const state = await this.litexmlToLexical(litexml);
    const children = (state as { root?: { children?: unknown[] } }).root?.children;
    if (!Array.isArray(children) || children.length === 0) {
      throw new DocumentCodecError('LiteXML produced an empty document');
    }
  }
}

let sharedCodec: HaklexDocumentCodec | undefined;

export function getDocumentCodec(): HaklexDocumentCodec {
  return (sharedCodec ??= new HaklexDocumentCodec());
}
