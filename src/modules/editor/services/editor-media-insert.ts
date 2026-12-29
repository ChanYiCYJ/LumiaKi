import {
  $createFileNode,
  $createImageNode,
  getResolvedEditNodes,
} from '@haklex/rich-editor/nodes';
import {
  $createParagraphNode,
  $createRangeSelection,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $insertNodes,
  $isRangeSelection,
  $setSelection,
  type LexicalEditor,
  type LexicalNode,
} from 'lexical';
import type { MediaAsset } from '@/lib/media';
import { $createLumiaAudioNode } from '../nodes/lumia-audio';

export interface CapturedEditorSelection {
  anchorKey: string;
  anchorOffset: number;
  anchorType: string;
  focusKey: string;
  focusOffset: number;
  focusType: string;
}

interface ResolvedNodeClass {
  getType: () => string;
  importJSON: (json: Record<string, unknown>) => LexicalNode;
}

/** Captures a RangeSelection outside of the editor update cycle. */
export function captureEditorSelection(editor: LexicalEditor): CapturedEditorSelection | null {
  return editor.getEditorState().read(() => captureCurrentSelection());
}

/** Captures the current RangeSelection. Must be called inside read/update. */
export function captureCurrentSelection(): CapturedEditorSelection | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return null;
  return {
    anchorKey: selection.anchor.key,
    anchorOffset: selection.anchor.offset,
    anchorType: selection.anchor.type,
    focusKey: selection.focus.key,
    focusOffset: selection.focus.offset,
    focusType: selection.focus.type,
  };
}

function restoreSelection(captured: CapturedEditorSelection): boolean {
  const anchorNode = $getNodeByKey(captured.anchorKey);
  const focusNode = $getNodeByKey(captured.focusKey);
  if (!anchorNode || !focusNode || !anchorNode.isAttached() || !focusNode.isAttached()) return false;
  const range = $createRangeSelection();
  range.anchor.set(
    captured.anchorKey,
    captured.anchorOffset,
    captured.anchorType === 'element' ? 'element' : 'text',
  );
  range.focus.set(
    captured.focusKey,
    captured.focusOffset,
    captured.focusType === 'element' ? 'element' : 'text',
  );
  $setSelection(range);
  return true;
}

/**
 * Finds the concrete node class registered in the active editor for a type.
 * Composed Haklex editors register EditNode subclasses (e.g. GalleryEditNode)
 * rather than the base classes exported from rich-ext-gallery, and Lexical
 * rejects constructing a node whose class differs from the registered one.
 */
function resolveNodeClass(type: string): ResolvedNodeClass | null {
  for (const entry of getResolvedEditNodes()) {
    const candidate = typeof entry === 'function' ? entry : entry.replace;
    if (typeof candidate !== 'function') continue;
    const typed = candidate as unknown as Partial<ResolvedNodeClass>;
    if (typed.getType?.() === type && typeof typed.importJSON === 'function') {
      return typed as ResolvedNodeClass;
    }
  }
  return null;
}

function extensionOf(filename: string): string | undefined {
  const match = /\.([a-z0-9]{1,8})$/i.exec(filename.trim());
  return match?.[1]?.toLowerCase();
}

function displayTitle(asset: MediaAsset): string {
  return asset.altText?.trim() || asset.originalFilename.replace(/\.[^.]+$/, '');
}

function imageDimensions(asset: MediaAsset): { width?: number; height?: number } {
  return asset.width && asset.height && asset.width > 0 && asset.height > 0
    ? { width: asset.width, height: asset.height }
    : {};
}

/**
 * Maps selected media-library assets onto Haklex nodes:
 * - one image → inline ImageNode (caption/alt editable through Haklex's editor)
 * - consecutive images (2+) → one GalleryNode so multi-image layout stays editable
 * - video → Haklex VideoNode with the library thumbnail as poster
 * - audio → Lumiaki LumiaAudioNode rendered by the shared public AudioPlayer
 * - document → Haklex FileNode block
 */
function buildInsertNodes(assets: MediaAsset[]): LexicalNode[] {
  const nodes: LexicalNode[] = [];
  let index = 0;
  while (index < assets.length) {
    const asset = assets[index];
    if (!asset) {
      index += 1;
      continue;
    }
    if (asset.kind === 'image') {
      let end = index;
      while (end < assets.length && assets[end]?.kind === 'image') end += 1;
      const images = assets.slice(index, end);
      if (images.length > 1) {
        const galleryClass = resolveNodeClass('gallery');
        if (galleryClass) {
          nodes.push(
            galleryClass.importJSON({
              type: 'gallery',
              images: images.map((item) => ({
                src: item.url,
                alt: displayTitle(item),
                ...imageDimensions(item),
              })),
              layout: 'grid',
              aspect: 'auto',
              fit: 'cover',
              version: 1,
            }),
          );
        }
      } else if (images[0]) {
        const image = images[0];
        const description = image.description?.trim();
        nodes.push(
          $createImageNode({
            src: image.url,
            altText: displayTitle(image),
            ...imageDimensions(image),
            ...(description ? { caption: description } : {}),
          }),
        );
      }
      index = end;
      continue;
    }
    if (asset.kind === 'video') {
      const videoClass = resolveNodeClass('video');
      if (videoClass) {
        nodes.push(
          videoClass.importJSON({
            type: 'video',
            src: asset.url,
            ...(asset.thumbnailUrl ? { poster: asset.thumbnailUrl } : {}),
            ...imageDimensions(asset),
            version: 1,
          }),
        );
      }
      index += 1;
      continue;
    }
    if (asset.kind === 'audio') {
      const description = asset.description?.trim();
      nodes.push(
        $createLumiaAudioNode({
          src: asset.url,
          title: displayTitle(asset),
          ...(asset.thumbnailUrl ? { poster: asset.thumbnailUrl } : {}),
          ...(description ? { caption: description } : {}),
        }),
      );
      index += 1;
      continue;
    }
    const ext = extensionOf(asset.originalFilename) ?? extensionOf(asset.filename);
    nodes.push(
      $createFileNode({
        src: asset.url,
        name: asset.originalFilename,
        size: asset.size,
        mimeType: asset.mimeType,
        ...(ext ? { ext } : {}),
        display: 'block',
      }),
    );
    index += 1;
  }
  return nodes;
}

function ensureTrailingParagraph(inserted: LexicalNode[]): void {
  const last = inserted[inserted.length - 1];
  if (!last || !last.isAttached()) return;
  if (last.getNextSibling()) return;
  const paragraph = $createParagraphNode();
  last.insertAfter(paragraph);
  paragraph.selectStart();
}

/**
 * Inserts library assets at the captured cursor position (or appends them when
 * the cursor is gone). Runs inside editor.focus so the inserted block is
 * immediately editable and the editor scrolls it into view.
 */
export function insertMediaAssets(
  editor: LexicalEditor,
  assets: MediaAsset[],
  captured?: CapturedEditorSelection | null,
): void {
  if (assets.length === 0) return;
  editor.focus(() => {
    editor.update(() => {
      const nodes = buildInsertNodes(assets);
      if (nodes.length === 0) return;
      if (captured) restoreSelection(captured);
      const selection = $getSelection();
      if ($isRangeSelection(selection)) {
        if (!selection.isCollapsed()) selection.removeText();
        $insertNodes(nodes);
        ensureTrailingParagraph(nodes);
        return;
      }
      const root = $getRoot();
      for (const node of nodes) root.append(node);
      ensureTrailingParagraph(nodes);
    });
  });
}
