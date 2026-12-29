import type { LitexmlRegistry } from '@haklex/rich-litexml';
import type { SerializedLexicalNode } from 'lexical';

export const AUDIO_NODE_TYPE = 'lumia-audio';
const AUDIO_TAG = 'audio';

function attributeMap(node: Record<string, unknown>): Record<string, string> {
  const attrs: Record<string, string> = {};
  const blockId = (node.$ as { blockId?: unknown } | undefined)?.blockId;
  if (typeof blockId === 'string' && blockId.trim()) attrs.id = blockId.trim();
  if (typeof node.src === 'string' && node.src.trim()) attrs.src = node.src.trim();
  if (typeof node.title === 'string' && node.title.trim()) attrs.title = node.title.trim();
  if (typeof node.poster === 'string' && node.poster.trim()) attrs.poster = node.poster.trim();
  if (typeof node.caption === 'string' && node.caption.trim()) attrs.caption = node.caption.trim();
  return attrs;
}

/**
 * Registers Lumiaki's audio block with a Haklex LiteXML registry. Both the
 * browser codec and the Worker codec call this on their own registry instance
 * so saved audio nodes round-trip through LiteXML without falling back to
 * opaque JSON nodes.
 */
export function registerLumiaLitexml(registry: LitexmlRegistry): void {
  registry.registerReader(AUDIO_TAG, (element) => {
    const node: Record<string, unknown> = {
      type: AUDIO_NODE_TYPE,
      src: element.getAttribute('src') ?? '',
      title: element.getAttribute('title') ?? undefined,
      poster: element.getAttribute('poster') ?? undefined,
      caption: element.getAttribute('caption') ?? undefined,
      version: 1,
    };
    const id = element.getAttribute('id');
    if (id) node.$ = { blockId: id };
    return node as unknown as SerializedLexicalNode;
  });

  registry.registerWriter(AUDIO_NODE_TYPE, (node) => {
    const record = node as unknown as Record<string, unknown>;
    return {
      tag: AUDIO_TAG,
      attrs: attributeMap(record),
      selfClosing: true,
    };
  });
}
