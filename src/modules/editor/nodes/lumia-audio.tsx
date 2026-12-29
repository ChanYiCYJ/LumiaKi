import type { EditorConfig, LexicalEditor, NodeKey, SerializedLexicalNode, Spread } from 'lexical';
import { DecoratorNode } from 'lexical';
import type { ReactElement } from 'react';
import { AudioPlayer } from '@/components/media/AudioPlayer';

export type SerializedLumiaAudioNode = Spread<
  {
    src: string;
    title?: string;
    poster?: string;
    caption?: string;
  },
  SerializedLexicalNode
>;

export interface LumiaAudioPayload {
  src: string;
  title?: string;
  poster?: string;
  caption?: string;
}

/**
 * Lumiaki's audio block for Haklex. Native Haklex modules cover image, video,
 * gallery and file nodes but not audio; this DecoratorNode stores the media
 * library URL plus optional title/poster/caption and renders the unified
 * public AudioPlayer in both editor and static renderer contexts.
 */
export class LumiaAudioNode extends DecoratorNode<ReactElement> {
  __src: string;
  __title?: string;
  __poster?: string;
  __caption?: string;

  static getType(): string {
    return 'lumia-audio';
  }

  static clone(node: LumiaAudioNode): LumiaAudioNode {
    return new LumiaAudioNode(
      {
        src: node.__src,
        title: node.__title,
        poster: node.__poster,
        caption: node.__caption,
      },
      node.__key,
    );
  }

  constructor(payload: LumiaAudioPayload, key?: NodeKey) {
    super(key);
    this.__src = payload.src;
    this.__title = payload.title;
    this.__poster = payload.poster;
    this.__caption = payload.caption;
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const div = document.createElement('div');
    div.className = 'rich-lumia-audio';
    return div;
  }

  updateDOM(): boolean {
    return false;
  }

  isInline(): boolean {
    return false;
  }

  static importJSON(serializedNode: SerializedLexicalNode & Record<string, unknown>): LumiaAudioNode {
    return $createLumiaAudioNode({
      src: typeof serializedNode.src === 'string' ? serializedNode.src : '',
      title: typeof serializedNode.title === 'string' ? serializedNode.title : undefined,
      poster: typeof serializedNode.poster === 'string' ? serializedNode.poster : undefined,
      caption: typeof serializedNode.caption === 'string' ? serializedNode.caption : undefined,
    }).updateFromJSON(serializedNode);
  }

  exportJSON(): SerializedLumiaAudioNode {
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

  getSrc(): string {
    return this.getLatest().__src;
  }

  getTitle(): string | undefined {
    return this.getLatest().__title;
  }

  getPoster(): string | undefined {
    return this.getLatest().__poster;
  }

  getCaption(): string | undefined {
    return this.getLatest().__caption;
  }

  setSrc(src: string): void {
    this.getWritable().__src = src;
  }

  setTitle(title: string | undefined): void {
    this.getWritable().__title = title;
  }

  setPoster(poster: string | undefined): void {
    this.getWritable().__poster = poster;
  }

  setCaption(caption: string | undefined): void {
    this.getWritable().__caption = caption;
  }

  decorate(_editor: LexicalEditor, _config: EditorConfig): ReactElement {
    return (
      <AudioPlayer
        caption={this.__caption}
        poster={this.__poster}
        src={this.__src}
        title={this.__title}
      />
    );
  }
}

export function $createLumiaAudioNode(payload: LumiaAudioPayload): LumiaAudioNode {
  return new LumiaAudioNode(payload);
}

export function $isLumiaAudioNode(node: unknown): node is LumiaAudioNode {
  return node instanceof LumiaAudioNode;
}
