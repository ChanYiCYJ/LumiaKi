import type {
  EditorConfig,
  LexicalEditor,
  LexicalNode,
  NodeKey,
  SerializedLexicalNode,
  Spread,
} from 'lexical';
import { DecoratorNode } from 'lexical';
import { type ComponentType, type ReactElement, useEffect, useState } from 'react';

type SerializedBlogWhiteboardNode = Spread<{ snapshot: string }, SerializedLexicalNode>;

interface WhiteboardRendererProps {
  snapshot: string;
}

/**
 * The whiteboard scene in Haklex 0.76.1 creates random element ids at module
 * scope. Cloudflare Workers rejects crypto usage outside request handlers, so
 * the real scene is loaded only in the browser. SSR emits a deterministic
 * placeholder and the reader-facing renderer hydrates in place.
 */
function LazyWhiteboard({ snapshot }: WhiteboardRendererProps) {
  const [Renderer, setRenderer] = useState<ComponentType<WhiteboardRendererProps> | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    import('@haklex/rich-ext-whiteboard/static')
      .then((module) => {
        if (active) setRenderer(() => module.WhiteboardSSRRenderer);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);

  if (Renderer) return <Renderer snapshot={snapshot} />;

  let elementCount: number | undefined;
  try {
    const parsed = JSON.parse(snapshot) as { elements?: Array<{ isDeleted?: boolean }> };
    if (Array.isArray(parsed.elements)) {
      elementCount = parsed.elements.filter((element) => !element?.isDeleted).length;
    }
  } catch {
    // Remote URL or delta snapshots are resolved by the client renderer.
  }

  return (
    <div className="rich-excalidraw-wrapper">
      <div
        aria-label="Whiteboard preview"
        className="lumia-whiteboard-placeholder"
        data-whiteboard-placeholder="true"
        role="img"
      >
        <span>{failed ? 'Whiteboard unavailable' : 'Whiteboard'}</span>
        {elementCount !== undefined && <span>{elementCount} elements</span>}
      </div>
    </div>
  );
}

export class BlogWhiteboardNode extends DecoratorNode<ReactElement> {
  __snapshot: string;

  static getType(): string {
    return 'excalidraw';
  }

  static clone(node: BlogWhiteboardNode): BlogWhiteboardNode {
    return new BlogWhiteboardNode(node.__snapshot, node.__key);
  }

  constructor(snapshot: string, key?: NodeKey) {
    super(key);
    this.__snapshot = snapshot;
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const element = document.createElement('div');
    element.className = 'rich-excalidraw-wrapper';
    return element;
  }

  updateDOM(): boolean {
    return false;
  }

  isInline(): boolean {
    return false;
  }

  static importJSON(
    serializedNode: SerializedLexicalNode & Record<string, unknown>,
  ): BlogWhiteboardNode {
    const serialized = serializedNode as unknown as SerializedBlogWhiteboardNode;
    return new BlogWhiteboardNode(serialized.snapshot ?? '').updateFromJSON(
      serializedNode,
    ) as BlogWhiteboardNode;
  }

  exportJSON(): SerializedBlogWhiteboardNode {
    return {
      ...super.exportJSON(),
      type: 'excalidraw',
      snapshot: this.__snapshot,
      version: 1,
    };
  }

  getSnapshot(): string {
    return this.__snapshot;
  }

  setSnapshot(snapshot: string): void {
    const writable = this.getWritable();
    writable.__snapshot = snapshot;
  }

  getTextContent(): string {
    return 'Whiteboard';
  }

  decorate(_editor: LexicalEditor, _config: EditorConfig): ReactElement {
    return <LazyWhiteboard snapshot={this.__snapshot} />;
  }
}

export function $isBlogWhiteboardNode(
  node: LexicalNode | null | undefined,
): node is BlogWhiteboardNode {
  return node instanceof BlogWhiteboardNode;
}
