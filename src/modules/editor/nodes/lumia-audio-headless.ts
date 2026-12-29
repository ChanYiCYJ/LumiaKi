import type { EditorConfig, LexicalEditor, NodeKey, SerializedLexicalNode } from 'lexical';
import { DecoratorNode } from 'lexical';

interface HeadlessLumiaAudioJSON extends SerializedLexicalNode {
  type: 'lumia-audio';
  src: string;
  title?: string;
  poster?: string;
  caption?: string;
  version: 1;
}

/**
 * Minimal headless counterpart of LumiaAudioNode. Used only by the Worker
 * document codec (Markdown conversion / validation), so it intentionally has
 * no React or browser dependencies.
 */
export class LumiaAudioHeadlessNode extends DecoratorNode<null> {
  __src: string;
  __title?: string;
  __poster?: string;
  __caption?: string;

  static getType(): string {
    return 'lumia-audio';
  }

  static clone(node: LumiaAudioHeadlessNode): LumiaAudioHeadlessNode {
    return new LumiaAudioHeadlessNode(
      {
        src: node.__src,
        title: node.__title,
        poster: node.__poster,
        caption: node.__caption,
      },
      node.__key,
    );
  }

  constructor(
    payload: { src: string; title?: string; poster?: string; caption?: string },
    key?: NodeKey,
  ) {
    super(key);
    this.__src = payload.src;
    this.__title = payload.title;
    this.__poster = payload.poster;
    this.__caption = payload.caption;
  }

  static importJSON(serializedNode: SerializedLexicalNode & Record<string, unknown>): LumiaAudioHeadlessNode {
    return new LumiaAudioHeadlessNode({
      src: typeof serializedNode.src === 'string' ? serializedNode.src : '',
      title: typeof serializedNode.title === 'string' ? serializedNode.title : undefined,
      poster: typeof serializedNode.poster === 'string' ? serializedNode.poster : undefined,
      caption: typeof serializedNode.caption === 'string' ? serializedNode.caption : undefined,
    }).updateFromJSON(serializedNode);
  }

  exportJSON(): HeadlessLumiaAudioJSON {
    return {
      ...super.exportJSON(),
      type: 'lumia-audio',
      src: this.__src,
      title: this.__title,
      poster: this.__poster,
      caption: this.__caption,
      version: 1,
    };
  }

  createDOM(_config: EditorConfig): HTMLElement {
    return null as unknown as HTMLElement;
  }

  updateDOM(): boolean {
    return false;
  }

  isInline(): boolean {
    return false;
  }

  decorate(_editor?: LexicalEditor, _config?: EditorConfig): null {
    return null;
  }
}
