import { DOMParser as LinkeDomDOMParser } from 'linkedom/worker';
import type { MediaListQuery, MediaRepository, MediaRowRecord } from '../db/media-repository';
import type { MediaRecord, MediaServicePort } from '@/ai/types/tool';
import { AppError, BadRequestError, NotFoundError, ServiceUnavailableError } from '../http/errors';
import {
  DEFAULT_MEDIA_CATEGORY,
  formatMediaSize,
  mediaKindFromMime,
  normalizeMediaCategory,
  normalizeMediaTags,
  type MediaAsset,
  type MediaFacets,
  type MediaKind,
  type MediaListResponse,
  type MediaReference,
} from '@/lib/media';
import type { MediaReferenceService } from './media-reference-service';

interface ExtensionRule {
  defaultMime: string;
  accepts: Record<string, string>;
}

const EXTENSION_RULES: Record<string, ExtensionRule> = {
  png: { defaultMime: 'image/png', accepts: { 'image/png': 'image/png' } },
  jpg: { defaultMime: 'image/jpeg', accepts: { 'image/jpeg': 'image/jpeg', 'image/jpg': 'image/jpeg' } },
  jpeg: { defaultMime: 'image/jpeg', accepts: { 'image/jpeg': 'image/jpeg', 'image/jpg': 'image/jpeg' } },
  webp: { defaultMime: 'image/webp', accepts: { 'image/webp': 'image/webp' } },
  gif: { defaultMime: 'image/gif', accepts: { 'image/gif': 'image/gif' } },
  avif: { defaultMime: 'image/avif', accepts: { 'image/avif': 'image/avif' } },
  svg: {
    defaultMime: 'image/svg+xml',
    accepts: {
      'image/svg+xml': 'image/svg+xml',
      'text/xml': 'image/svg+xml',
      'application/xml': 'image/svg+xml',
      'text/plain': 'image/svg+xml',
    },
  },
  mp4: { defaultMime: 'video/mp4', accepts: { 'video/mp4': 'video/mp4', 'video/x-m4v': 'video/mp4' } },
  m4v: { defaultMime: 'video/mp4', accepts: { 'video/mp4': 'video/mp4', 'video/x-m4v': 'video/mp4' } },
  webm: {
    defaultMime: 'video/webm',
    accepts: { 'video/webm': 'video/webm', 'audio/webm': 'audio/webm' },
  },
  ogv: { defaultMime: 'video/ogg', accepts: { 'video/ogg': 'video/ogg' } },
  ogg: {
    defaultMime: 'audio/ogg',
    accepts: { 'audio/ogg': 'audio/ogg', 'video/ogg': 'video/ogg', 'application/ogg': 'audio/ogg' },
  },
  oga: { defaultMime: 'audio/ogg', accepts: { 'audio/ogg': 'audio/ogg' } },
  mp3: {
    defaultMime: 'audio/mpeg',
    accepts: { 'audio/mpeg': 'audio/mpeg', 'audio/mp3': 'audio/mpeg' },
  },
  wav: {
    defaultMime: 'audio/wav',
    accepts: { 'audio/wav': 'audio/wav', 'audio/wave': 'audio/wav', 'audio/x-wav': 'audio/wav' },
  },
  m4a: {
    defaultMime: 'audio/mp4',
    accepts: {
      'audio/mp4': 'audio/mp4',
      'audio/x-m4a': 'audio/mp4',
      'audio/m4a': 'audio/mp4',
    },
  },
  aac: {
    defaultMime: 'audio/aac',
    accepts: { 'audio/aac': 'audio/aac', 'audio/x-aac': 'audio/aac' },
  },
  flac: {
    defaultMime: 'audio/flac',
    accepts: { 'audio/flac': 'audio/flac', 'audio/x-flac': 'audio/flac' },
  },
  pdf: { defaultMime: 'application/pdf', accepts: { 'application/pdf': 'application/pdf' } },
  md: {
    defaultMime: 'text/markdown',
    accepts: {
      'text/markdown': 'text/markdown',
      'text/x-markdown': 'text/markdown',
      'text/plain': 'text/markdown',
    },
  },
  markdown: {
    defaultMime: 'text/markdown',
    accepts: {
      'text/markdown': 'text/markdown',
      'text/x-markdown': 'text/markdown',
      'text/plain': 'text/markdown',
    },
  },
};

const MIME_EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/ogg': 'ogv',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
  'application/pdf': 'pdf',
  'text/markdown': 'md',
};

const MARKDOWN_EXTENSIONS = /\.(md|markdown)$/i;
const GENERIC_BROWSER_MIMES = new Set(['', 'application/octet-stream']);
const ALL_ALLOWED_MIMES = new Set<string>([
  ...Object.values(EXTENSION_RULES).map((rule) => rule.defaultMime),
  ...Object.values(EXTENSION_RULES).flatMap((rule) => Object.values(rule.accepts)),
]);

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_AUDIO_BYTES = 30 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;
const MAX_SVG_BYTES = 5 * 1024 * 1024;

const UPLOAD_TYPE_MESSAGE =
  '只允许上传图片（PNG/JPEG/WebP/GIF/AVIF/SVG）、视频（MP4/WebM/OGG）、音频（MP3/WAV/OGG/M4A/AAC/FLAC）、PDF 或 Markdown 文件';

export function baseMimeType(mimeType: string): string {
  return mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
}

function asciiAt(bytes: Uint8Array, offset: number, value: string): boolean {
  if (offset < 0 || offset + value.length > bytes.length) return false;
  for (let i = 0; i < value.length; i += 1) {
    if (bytes[offset + i] !== value.charCodeAt(i)) return false;
  }
  return true;
}

function bytesAt(bytes: Uint8Array, offset: number, signature: number[]): boolean {
  if (offset < 0 || offset + signature.length > bytes.length) return false;
  return signature.every((value, index) => bytes[offset + index] === value);
}

/**
 * Content-level signature validation. Extension and browser MIME checks alone
 * are trivially spoofed (for example HTML bytes renamed to `.png`), so the
 * uploaded bytes must carry a real container signature for the declared type.
 * SVG is validated separately by `sanitizeSvg`, Markdown is plain UTF-8 text.
 */
export function contentMatchesMimeType(bytes: Uint8Array, mimeType: string): boolean {
  const mime = baseMimeType(mimeType);
  const len = bytes.length;
  if (len === 0) return false;
  switch (mime) {
    case 'image/png':
      return bytesAt(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'image/jpeg':
      return bytesAt(bytes, 0, [0xff, 0xd8, 0xff]);
    case 'image/gif':
      return asciiAt(bytes, 0, 'GIF87a') || asciiAt(bytes, 0, 'GIF89a');
    case 'image/webp':
      return len >= 12 && asciiAt(bytes, 0, 'RIFF') && asciiAt(bytes, 8, 'WEBP');
    case 'image/avif': {
      // ISO-BMFF `ftyp` box with an AVIF brand (or compatible brand nearby).
      if (len < 12 || !asciiAt(bytes, 4, 'ftyp')) return false;
      const head = asciiAt(bytes, 8, 'avif') || asciiAt(bytes, 8, 'avis');
      if (head) return true;
      const limit = Math.min(len, 64);
      for (let i = 8; i + 4 <= limit; i += 1) {
        if (asciiAt(bytes, i, 'avif') || asciiAt(bytes, i, 'avis')) return true;
      }
      return false;
    }
    case 'image/svg+xml':
      // Sanitized by DOMParser (root must be <svg>) in prepareUploadFile.
      return true;
    case 'video/mp4':
    case 'audio/mp4':
      return len >= 12 && asciiAt(bytes, 4, 'ftyp');
    case 'video/webm':
    case 'audio/webm':
      return bytesAt(bytes, 0, [0x1a, 0x45, 0xdf, 0xa3]);
    case 'video/ogg':
    case 'audio/ogg':
      return asciiAt(bytes, 0, 'OggS');
    case 'audio/mpeg':
      return (
        asciiAt(bytes, 0, 'ID3') ||
        (bytes[0] === 0xff && bytes.length > 1 && (bytes[1]! & 0xe0) === 0xe0)
      );
    case 'audio/wav':
      return len >= 12 && asciiAt(bytes, 0, 'RIFF') && asciiAt(bytes, 8, 'WAVE');
    case 'audio/aac':
      return (
        asciiAt(bytes, 0, 'ID3') ||
        (bytes[0] === 0xff && bytes.length > 1 && (bytes[1]! & 0xf6) === 0xf0)
      );
    case 'audio/flac':
      return asciiAt(bytes, 0, 'fLaC');
    case 'application/pdf':
      return asciiAt(bytes, 0, '%PDF-');
    case 'text/markdown':
      return !bytes.includes(0);
    default:
      return false;
  }
}

export function isMarkdownFile(filename: string, mimeType = ''): boolean {
  const base = baseMimeType(mimeType);
  if (base === 'text/markdown' || base === 'text/x-markdown') return true;
  if (base !== '' && base !== 'text/plain' && base !== 'application/octet-stream') return false;
  return MARKDOWN_EXTENSIONS.test(filename);
}

export interface MediaTextReader {
  readText(id: string, maxBytes: number): Promise<{ text: string; truncated: boolean } | null>;
}

export function maxUploadBytesForMime(mimeType: string): number {
  const kind = mediaKindFromMime(mimeType);
  if (kind === 'image') return baseMimeType(mimeType) === 'image/svg+xml' ? MAX_SVG_BYTES : MAX_IMAGE_BYTES;
  if (kind === 'video') return MAX_VIDEO_BYTES;
  if (kind === 'audio') return MAX_AUDIO_BYTES;
  return MAX_DOCUMENT_BYTES;
}

function extensionOf(filename: string): string {
  const match = /\.([a-z0-9]{1,8})$/i.exec(filename.trim());
  return match?.[1]?.toLowerCase() ?? '';
}

/**
 * Normalizes browser-reported MIME types against the file extension. Browsers
 * report generic or empty types for many media files, so the extension drives
 * the canonical MIME; misleading combinations (e.g. `.md` sent as `text/html`)
 * are rejected.
 */
export function normalizeUploadMime(filename: string, mimeType: string): string | null {
  const ext = extensionOf(filename);
  const base = baseMimeType(mimeType);
  const rule = ext ? EXTENSION_RULES[ext] : undefined;
  if (ext) {
    if (!rule) return null;
    if (GENERIC_BROWSER_MIMES.has(base)) return rule.defaultMime;
    return rule.accepts[base] ?? null;
  }
  // No extension: only accept an explicitly known MIME (except Markdown, which
  // must be identifiable by extension).
  if (!base || !ALL_ALLOWED_MIMES.has(base)) return null;
  if (base === 'text/markdown' || base === 'text/x-markdown') return null;
  return base;
}

function extensionForMime(mimeType: string): string {
  return MIME_EXTENSION[baseMimeType(mimeType)] ?? 'bin';
}

function stripControlChars(value: string): string {
  let out = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 32 && code !== 127) out += char;
  }
  return out;
}

function sanitizeBasename(name: string): string {
  return stripControlChars((name || '').replace(/\\/g, '/').split('/').pop() ?? '')
    .trim()
    .slice(0, 200);
}

export function sanitizeDisplayFilename(
  name: string,
  mimeType: string,
  fallback = 'upload',
): string {
  const base = sanitizeBasename(name)
    .replace(/[<>:"|?*]/g, '_')
    .replace(/[^\w.\- ()\u4e00-\u9fff]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const cleaned = base.replace(/^\.+/, '') || fallback;
  const ext = extensionForMime(mimeType);
  if (!/\.[a-z0-9]{1,8}$/i.test(cleaned)) return `${cleaned}.${ext}`;
  return cleaned;
}

function validDimension(value: unknown): number | null {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(numeric)) return null;
  const rounded = Math.round(numeric);
  if (rounded < 1 || rounded > 50_000) return null;
  return rounded;
}

function validDims(width: unknown, height: unknown): { width: number; height: number } | null {
  const w = validDimension(width);
  const h = validDimension(height);
  return w && h ? { width: w, height: h } : null;
}

// ---------------------------------------------------------------------------
// Image dimension detection (PNG / JPEG / GIF / WebP / AVIF / SVG)
// ---------------------------------------------------------------------------

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function jpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    let marker = bytes[offset + 1]!;
    while (marker === 0xff) {
      offset += 1;
      marker = bytes[offset + 1]!;
    }
    offset += 2;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) break;
    const length = (bytes[offset]! << 8) | bytes[offset + 1]!;
    if (length < 2) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 6 < bytes.length) {
      const height = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
      const width = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      return validDims(width, height);
    }
    offset += length;
  }
  return null;
}

function webpDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null;
  const chunk = ascii(bytes, 12, 4);
  if (chunk === 'VP8X') {
    const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
    const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
    return validDims(width, height);
  }
  if (chunk === 'VP8 ') {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    const width = (bytes[26]! | (bytes[27]! << 8)) & 0x3fff;
    const height = (bytes[28]! | (bytes[29]! << 8)) & 0x3fff;
    return validDims(width, height);
  }
  if (chunk === 'VP8L') {
    if (bytes[20] !== 0x2f) return null;
    const b0 = bytes[21]!;
    const b1 = bytes[22]!;
    const b2 = bytes[23]!;
    const b3 = bytes[24]!;
    const width = 1 + ((b0 | (b1 << 8)) & 0x3fff);
    const height = 1 + (((b1 >>> 6) | (b2 << 2) | (b3 << 10)) & 0x3fff);
    return validDims(width, height);
  }
  return null;
}

function avifDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  for (let i = 4; i + 16 <= bytes.length; i += 1) {
    if (bytes[i] === 0x69 && bytes[i + 1] === 0x73 && bytes[i + 2] === 0x70 && bytes[i + 3] === 0x65) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const width = view.getUint32(i + 8, false);
      const height = view.getUint32(i + 12, false);
      const dims = validDims(width, height);
      if (dims) return dims;
    }
  }
  return null;
}

export function detectImageDimensions(
  bytes: Uint8Array,
  mimeType: string,
): { width: number; height: number } | null {
  const base = baseMimeType(mimeType);
  try {
    if (base === 'image/png') {
      if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e) return null;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return validDims(view.getUint32(16, false), view.getUint32(20, false));
    }
    if (base === 'image/gif') {
      if (bytes.length < 10 || ascii(bytes, 0, 3) !== 'GIF') return null;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return validDims(view.getUint16(6, true), view.getUint16(8, true));
    }
    if (base === 'image/jpeg') return jpegDimensions(bytes);
    if (base === 'image/webp') return webpDimensions(bytes);
    if (base === 'image/avif') return avifDimensions(bytes);
  } catch {
    return null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// SVG sanitization
// ---------------------------------------------------------------------------

const SVG_FORBIDDEN_TAGS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'handler',
  'listener',
  'set',
  'animate',
  'animatemotion',
  'animatetransform',
  'discache',
  'cursor',
  'link',
  'meta',
  'base',
  'style',
]);

const SVG_SAFE_DATA_IMAGE = /^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i;

function sanitizeSvgElement(element: Element): void {
  const children = Array.from(element.childNodes);
  for (const child of children) {
    if (child.nodeType === 1) {
      const childTag = ((child as Element).localName || (child as Element).tagName || '').toLowerCase();
      if (SVG_FORBIDDEN_TAGS.has(childTag)) {
        child.parentNode?.removeChild(child);
      } else {
        sanitizeSvgElement(child as Element);
      }
    }
  }
  const attributes = Array.from(element.attributes ?? []);
  for (const attr of attributes) {
    const name = attr.name.toLowerCase();
    const value = attr.value.trim();
    if (name.startsWith('on')) {
      element.removeAttribute(attr.name);
      continue;
    }
    if (name === 'href' || name === 'xlink:href' || name === 'src') {
      const allowed = value.startsWith('#') || SVG_SAFE_DATA_IMAGE.test(value);
      if (!allowed) element.removeAttribute(attr.name);
      continue;
    }
    if (name === 'style') {
      if (/url\s*\(|expression|@import|javascript:/i.test(value)) element.removeAttribute(attr.name);
      continue;
    }
    if (/url\s*\(\s*['"]?(?!#)/i.test(value) || /javascript:/i.test(value)) {
      element.removeAttribute(attr.name);
    }
  }
}

export function sanitizeSvg(input: string): {
  svg: string;
  width: number | null;
  height: number | null;
} {
  let doc: Document;
  try {
    doc = new LinkeDomDOMParser().parseFromString(input, 'image/svg+xml') as unknown as Document;
  } catch {
    throw new BadRequestError('SVG 文件无法解析');
  }
  const root = doc.documentElement as Element | null;
  if (!root || (root.localName || root.tagName || '').toLowerCase() !== 'svg') {
    throw new BadRequestError('SVG 文件无效');
  }
  sanitizeSvgElement(root);
  if (!root.getAttribute('xmlns')) {
    root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }
  const widthAttr = Number.parseFloat(root.getAttribute('width') ?? '');
  const heightAttr = Number.parseFloat(root.getAttribute('height') ?? '');
  let width = Number.isFinite(widthAttr) ? validDimension(widthAttr) : null;
  let height = Number.isFinite(heightAttr) ? validDimension(heightAttr) : null;
  if (!width || !height) {
    const viewBox = root.getAttribute('viewBox') ?? '';
    const parts = viewBox
      .trim()
      .split(/[\s,]+/)
      .map((part) => Number.parseFloat(part));
    if (parts.length === 4 && parts.every((part) => Number.isFinite(part))) {
      const viewWidth = validDimension(parts[2]);
      const viewHeight = validDimension(parts[3]);
      if (viewWidth && viewHeight) {
        width = viewWidth;
        height = viewHeight;
      }
    }
  }
  const svg = root.toString();
  return { svg, width: width ?? null, height: height ?? null };
}

// ---------------------------------------------------------------------------
// Upload preparation helpers
// ---------------------------------------------------------------------------

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

interface PreparedThumbnail {
  bytes: ArrayBuffer;
  mimeType: string;
  ext: string;
}

async function prepareThumbnail(file: File | null | undefined): Promise<PreparedThumbnail | null> {
  if (!file) return null;
  if (typeof file.size !== 'number' || typeof file.arrayBuffer !== 'function') return null;
  if (file.size <= 0) return null;
  if (file.size > MAX_THUMBNAIL_BYTES) {
    throw new BadRequestError('缩略图或视频封面不能超过 2MB');
  }
  const base = baseMimeType(file.type);
  const normalized =
    base === 'image/webp'
      ? 'image/webp'
      : base === 'image/png'
        ? 'image/png'
        : base === 'image/jpeg' || base === 'image/jpg'
          ? 'image/jpeg'
          : null;
  if (!normalized) throw new BadRequestError('缩略图只支持 WebP、JPEG 或 PNG');
  const bytes = await file.arrayBuffer();
  if (!contentMatchesMimeType(new Uint8Array(bytes), normalized)) {
    throw new BadRequestError('缩略图内容无效');
  }
  return { bytes, mimeType: normalized, ext: extensionForMime(normalized) };
}

interface PreparedUpload {
  filename: string;
  originalFilename: string;
  mimeType: string;
  kind: MediaKind;
  size: number;
  bytes: ArrayBuffer;
  width: number | null;
  height: number | null;
  checksum: string;
}

async function prepareUploadFile(
  file: File,
  fallback?: { width?: unknown; height?: unknown },
): Promise<PreparedUpload> {
  if (!file || typeof file.size !== 'number' || typeof file.arrayBuffer !== 'function') {
    throw new BadRequestError('缺少上传文件');
  }
  if (file.size <= 0) throw new BadRequestError('文件为空');
  const originalFilename = sanitizeBasename(file.name || 'upload') || 'upload';
  const normalizedMime = normalizeUploadMime(originalFilename, file.type);
  if (!normalizedMime) {
    throw new BadRequestError(UPLOAD_TYPE_MESSAGE);
  }
  const limit = maxUploadBytesForMime(normalizedMime);
  if (file.size > limit) {
    throw new BadRequestError(
      `文件超过大小限制（${formatMediaSize(limit)}），请压缩后重新上传`,
    );
  }
  const kind = mediaKindFromMime(normalizedMime);
  let bytes = await file.arrayBuffer();
  let width: number | null = null;
  let height: number | null = null;

  if (normalizedMime === 'image/svg+xml') {
    const text = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
    const sanitized = sanitizeSvg(text);
    bytes = toArrayBuffer(new TextEncoder().encode(sanitized.svg));
    width = sanitized.width;
    height = sanitized.height;
  } else if (!contentMatchesMimeType(new Uint8Array(bytes), normalizedMime)) {
    throw new BadRequestError('文件内容与类型不匹配，请上传真实的媒体文件');
  } else if (kind === 'image') {
    const detected = detectImageDimensions(new Uint8Array(bytes), normalizedMime);
    if (detected) {
      width = detected.width;
      height = detected.height;
    }
  }
  if ((!width || !height) && (kind === 'image' || kind === 'video')) {
    const fallbackDims = validDims(fallback?.width, fallback?.height);
    if (fallbackDims) {
      width = fallbackDims.width;
      height = fallbackDims.height;
    }
  }
  const checksum = await sha256Hex(bytes);
  if (bytes.byteLength === 0) throw new BadRequestError('文件为空');
  const filename = sanitizeDisplayFilename(originalFilename, normalizedMime);
  return {
    filename,
    originalFilename: originalFilename.slice(0, 200),
    mimeType: normalizedMime,
    kind,
    size: bytes.byteLength,
    bytes,
    width,
    height,
    checksum,
  };
}

function extensionFromFilename(filename: string, mimeType: string): string {
  const ext = extensionOf(filename);
  return ext && EXTENSION_RULES[ext] ? ext : extensionForMime(mimeType);
}

function toMediaRecord(
  row: MediaRowRecord,
  usageCount?: number,
  references?: MediaReference[],
): MediaAsset {
  const kind = mediaKindFromMime(row.mimeType);
  const thumbnailUrl = row.thumbnailR2Key
    ? `/api/media/${row.id}/thumb`
    : kind === 'image'
      ? row.url
      : null;
  return {
    id: row.id,
    filename: row.filename,
    originalFilename: row.originalFilename,
    mimeType: row.mimeType,
    kind,
    size: row.size,
    url: row.url,
    thumbnailUrl,
    altText: row.altText,
    description: row.description,
    category: row.category,
    tags: row.tags,
    width: row.width,
    height: row.height,
    uploadedBy: row.uploadedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    usageCount: usageCount ?? 0,
    ...(references ? { references } : {}),
  };
}

export interface MediaUploadInput {
  file: File;
  altText?: string;
  description?: string;
  category?: string;
  tags?: string[];
  thumbnail?: File | null;
  width?: number;
  height?: number;
  uploadedBy: string;
}

export interface MediaMetadataInput {
  filename?: string;
  altText?: string | null;
  description?: string | null;
  category?: string;
  tags?: string[];
}

export interface MediaObject {
  body: ReadableStream;
  size: number;
  totalSize: number;
  contentType: string;
  mimeType: string;
  etag: string;
  filename: string;
  updatedAt: string;
}

export class MediaService implements MediaServicePort {
  constructor(
    private readonly media: MediaRepository,
    private readonly env: Cloudflare.Env,
    private readonly references?: MediaReferenceService,
  ) {}

  private requireBucket(): R2Bucket {
    if (!this.env.MEDIA) throw new ServiceUnavailableError('R2 MEDIA binding 未配置');
    return this.env.MEDIA;
  }

  async queryMedia(input: MediaListQuery): Promise<MediaListResponse> {
    const [{ items, total }, facets] = await Promise.all([
      this.media.list(input),
      this.media.facets(),
    ]);
    let media = items.map((row) => toMediaRecord(row));
    if (this.references && media.length > 0) {
      const counts = await this.references.usageCounts(media.map((item) => item.id));
      media = media.map((item) => ({ ...item, usageCount: counts.get(item.id) ?? 0 }));
    }
    return { media, total, facets: facets as MediaFacets };
  }

  async getMediaDetail(id: string): Promise<MediaAsset | null> {
    const row = await this.media.getById(id);
    if (!row) return null;
    const refs = this.references ? await this.references.findForMedia(id) : [];
    return toMediaRecord(row, refs.length, refs);
  }

  async searchMedia(input: {
    query?: string;
    limit: number;
    kind?: MediaKind;
  }): Promise<MediaRecord[]> {
    const rows = await this.media.search({
      ...(input.query ? { query: input.query } : {}),
      ...(input.kind ? { kind: input.kind } : {}),
      limit: input.limit,
    });
    return rows.map((row) => toMediaRecord(row));
  }

  async getMedia(id: string): Promise<MediaRecord | null> {
    const row = await this.media.getById(id);
    return row ? toMediaRecord(row) : null;
  }

  async updateMediaMetadata(
    id: string,
    input: {
      filename?: string;
      altText?: string | null;
      description?: string | null;
      category?: string;
      tags?: string[];
    },
  ): Promise<MediaRecord | null> {
    const updated = await this.updateMetadata(id, input);
    return updated ?? null;
  }

  async uploadAsset(
    input: MediaUploadInput,
  ): Promise<{ media: MediaAsset; deduplicated: boolean }> {
    const bucket = this.requireBucket();
    const prepared = await prepareUploadFile(input.file, {
      width: input.width,
      height: input.height,
    });
    const thumbnail = await prepareThumbnail(input.thumbnail);

    const existing = await this.media.findByChecksum(prepared.checksum, prepared.size);
    if (existing && existing.mimeType === prepared.mimeType) {
      let row = existing;
      if (thumbnail && !existing.thumbnailR2Key) {
        const thumbKey = `media/thumbs/${crypto.randomUUID()}.${thumbnail.ext}`;
        await bucket.put(thumbKey, thumbnail.bytes, {
          httpMetadata: {
            contentType: thumbnail.mimeType,
            cacheControl: 'public, max-age=0, must-revalidate',
          },
        });
        row = (await this.media.updateThumbnail(existing.id, thumbKey, thumbnail.mimeType)) ?? existing;
      }
      return { media: toMediaRecord(row), deduplicated: true };
    }

    const ext = extensionFromFilename(prepared.filename, prepared.mimeType);
    const id = crypto.randomUUID();
    const date = new Date().toISOString().slice(0, 10);
    const r2Key = `media/${date}/${crypto.randomUUID()}.${ext}`;
    const url = `/api/media/${id}/content`;
    await bucket.put(r2Key, prepared.bytes, {
      httpMetadata: {
        contentType: prepared.mimeType,
        cacheControl: 'public, max-age=0, must-revalidate',
      },
      customMetadata: {
        originalName: prepared.originalFilename,
        uploadedBy: input.uploadedBy,
      },
    });

    let thumbnailR2Key: string | null = null;
    let thumbnailMimeType: string | null = null;
    if (thumbnail) {
      thumbnailR2Key = `media/thumbs/${crypto.randomUUID()}.${thumbnail.ext}`;
      thumbnailMimeType = thumbnail.mimeType;
      await bucket.put(thumbnailR2Key, thumbnail.bytes, {
        httpMetadata: {
          contentType: thumbnail.mimeType,
          cacheControl: 'public, max-age=0, must-revalidate',
        },
      });
    }

    try {
      const row = await this.media.create({
        id,
        filename: prepared.filename,
        originalFilename: prepared.originalFilename,
        mimeType: prepared.mimeType,
        size: prepared.size,
        r2Key,
        url,
        altText: input.altText?.trim() ? input.altText.trim().slice(0, 500) : null,
        description: input.description?.trim() ? input.description.trim().slice(0, 2000) : null,
        category: input.category?.trim()
          ? normalizeMediaCategory(input.category)
          : DEFAULT_MEDIA_CATEGORY,
        tags: normalizeMediaTags(input.tags ?? []),
        width: prepared.width,
        height: prepared.height,
        thumbnailR2Key,
        thumbnailMimeType,
        checksum: prepared.checksum,
        uploadedBy: input.uploadedBy,
      });
      return { media: toMediaRecord(row), deduplicated: false };
    } catch (error) {
      await Promise.allSettled([
        bucket.delete(r2Key),
        thumbnailR2Key ? bucket.delete(thumbnailR2Key) : Promise.resolve(),
      ]);
      throw error;
    }
  }

  /** Backwards-compatible upload entry used by Agent API / tests. */
  async upload(input: MediaUploadInput): Promise<MediaRecord> {
    const { media } = await this.uploadAsset(input);
    return media;
  }

  async replaceMedia(
    id: string,
    input: {
      file: File;
      uploadedBy: string;
      thumbnail?: File | null;
      width?: number;
      height?: number;
    },
  ): Promise<{ media: MediaAsset; deduplicated: boolean } | null> {
    const bucket = this.requireBucket();
    const existing = await this.media.getById(id);
    if (!existing) return null;
    const prepared = await prepareUploadFile(input.file, {
      width: input.width,
      height: input.height,
    });
    const thumbnail = await prepareThumbnail(input.thumbnail);

    // A replacement that is byte-identical to another asset reuses nothing:
    // the id/URL must stay attached to this row so existing references update.
    const ext = extensionFromFilename(prepared.filename, prepared.mimeType);
    const date = new Date().toISOString().slice(0, 10);
    const newR2Key = `media/${date}/${crypto.randomUUID()}.${ext}`;
    await bucket.put(newR2Key, prepared.bytes, {
      httpMetadata: {
        contentType: prepared.mimeType,
        cacheControl: 'public, max-age=0, must-revalidate',
      },
      customMetadata: {
        originalName: prepared.originalFilename,
        uploadedBy: input.uploadedBy,
        replacedAt: new Date().toISOString(),
      },
    });

    let newThumbKey: string | null = null;
    let newThumbMime: string | null = null;
    if (thumbnail) {
      newThumbKey = `media/thumbs/${crypto.randomUUID()}.${thumbnail.ext}`;
      newThumbMime = thumbnail.mimeType;
      await bucket.put(newThumbKey, thumbnail.bytes, {
        httpMetadata: {
          contentType: thumbnail.mimeType,
          cacheControl: 'public, max-age=0, must-revalidate',
        },
      });
    }

    const row = await this.media.replaceFile(id, {
      filename: prepared.filename,
      originalFilename: prepared.originalFilename,
      mimeType: prepared.mimeType,
      size: prepared.size,
      r2Key: newR2Key,
      width: prepared.width,
      height: prepared.height,
      thumbnailR2Key: newThumbKey,
      thumbnailMimeType: newThumbMime,
      checksum: prepared.checksum,
    });
    if (!row) {
      await Promise.allSettled([
        bucket.delete(newR2Key),
        newThumbKey ? bucket.delete(newThumbKey) : Promise.resolve(),
      ]);
      return null;
    }

    const staleKeys = [existing.r2Key, existing.thumbnailR2Key].filter(
      (key): key is string => Boolean(key) && key !== newR2Key && key !== newThumbKey,
    );
    if (staleKeys.length > 0) {
      await Promise.allSettled(staleKeys.map((key) => bucket.delete(key)));
    }
    return { media: toMediaRecord(row), deduplicated: false };
  }

  async updateMetadata(id: string, input: MediaMetadataInput): Promise<MediaAsset | null> {
    const existing = await this.media.getById(id);
    if (!existing) return null;
    const filename =
      input.filename !== undefined
        ? sanitizeDisplayFilename(input.filename, existing.mimeType, 'upload')
        : existing.filename;
    const altText =
      input.altText !== undefined
        ? input.altText?.trim()
          ? input.altText.trim().slice(0, 500)
          : null
        : existing.altText;
    const description =
      input.description !== undefined
        ? input.description?.trim()
          ? input.description.trim().slice(0, 2000)
          : null
        : existing.description;
    const category =
      input.category !== undefined
        ? normalizeMediaCategory(input.category)
        : existing.category;
    const tags = input.tags !== undefined ? normalizeMediaTags(input.tags) : existing.tags;
    const row = await this.media.updateMetadata(id, {
      filename,
      altText,
      description,
      category,
      tags,
    });
    return row ? toMediaRecord(row) : null;
  }

  async updateAltText(id: string, altText: string | null): Promise<MediaRecord | null> {
    const normalized = altText?.trim() ? altText.trim().slice(0, 500) : null;
    const row = await this.media.updateAltText(id, normalized);
    return row ? toMediaRecord(row) : null;
  }

  /**
   * Delete with reference protection. When `force` is false and any post,
   * page, setting, avatar or chat attachment still uses the asset, throws a
   * 409 MEDIA_IN_USE error carrying the reference list.
   */
  async deleteMediaChecked(id: string, options: { force?: boolean } = {}): Promise<boolean> {
    const existing = await this.media.getById(id);
    if (!existing) return false;
    if (this.references && !options.force) {
      const refs = await this.references.findForMedia(id);
      if (refs.length > 0) {
        throw new AppError(
          409,
          'MEDIA_IN_USE',
          `该媒体仍被 ${refs.length} 处内容引用，无法删除`,
          { details: { references: refs } },
        );
      }
    }
    return this.deleteMedia(id);
  }

  /** 先删 D1 行让内容端点立即 404，再尽力清理 R2 对象。 */
  async deleteMedia(id: string): Promise<boolean> {
    const row = await this.media.delete(id);
    if (!row) return false;
    if (this.env.MEDIA) {
      const keys = [row.r2Key, row.thumbnailR2Key].filter((key): key is string => Boolean(key));
      try {
        await Promise.all(keys.map((key) => this.env.MEDIA.delete(key)));
      } catch (error) {
        console.error('[media] R2 delete failed', {
          mediaId: id,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return true;
  }

  async readText(
    id: string,
    maxBytes: number,
  ): Promise<{ text: string; truncated: boolean } | null> {
    const bucket = this.requireBucket();
    const row = await this.media.getById(id);
    if (!row || !isMarkdownFile(row.filename, row.mimeType)) return null;
    const budget = Math.max(1, Math.floor(maxBytes));
    const object = await bucket.get(row.r2Key, {
      range: { offset: 0, length: budget + 1 },
    });
    if (!object) throw new NotFoundError('媒体文件不存在');
    const buffer = await object.arrayBuffer();
    const truncated = buffer.byteLength > budget;
    const view = truncated ? buffer.slice(0, budget) : buffer;
    const text = new TextDecoder('utf-8').decode(view).replace(/^\uFEFF/, '');
    return { text, truncated };
  }

  async getObject(
    id: string,
    options: { range?: { offset: number; length: number } } = {},
  ): Promise<MediaObject | null> {
    const bucket = this.requireBucket();
    const row = await this.media.getById(id);
    if (!row) return null;
    const object = options.range
      ? await bucket.get(row.r2Key, {
          range: { offset: options.range.offset, length: options.range.length },
        })
      : await bucket.get(row.r2Key);
    if (!object) throw new NotFoundError('媒体文件不存在');
    return {
      body: object.body,
      size: object.size,
      totalSize: row.size,
      contentType: object.httpMetadata?.contentType ?? row.mimeType,
      mimeType: row.mimeType,
      etag: object.httpEtag,
      filename: row.filename,
      updatedAt: row.updatedAt,
    };
  }

  async getThumbnail(id: string): Promise<MediaObject | null> {
    const bucket = this.requireBucket();
    const row = await this.media.getById(id);
    if (!row) return null;
    if (row.thumbnailR2Key) {
      const object = await bucket.get(row.thumbnailR2Key);
      if (object) {
        return {
          body: object.body,
          size: object.size,
          totalSize: object.size,
          contentType: object.httpMetadata?.contentType ?? row.thumbnailMimeType ?? 'image/webp',
          mimeType: row.thumbnailMimeType ?? 'image/webp',
          etag: object.httpEtag,
          filename: row.filename,
          updatedAt: row.updatedAt,
        };
      }
    }
    if (mediaKindFromMime(row.mimeType) === 'image') {
      return this.getObject(id);
    }
    return null;
  }
}
