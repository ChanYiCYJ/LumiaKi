/** Attachment types accepted by the admin / Studio AI chat composer. */
export const ALLOWED_AI_ATTACHMENT_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'application/pdf',
]);

export const MARKDOWN_ATTACHMENT_FILE = /\.(md|markdown)$/i;
export const MARKDOWN_ATTACHMENT_BROWSER_TYPES = new Set([
  '',
  'text/markdown',
  'text/x-markdown',
  'text/plain',
  'application/octet-stream',
]);

/**
 * The media library can hold images (including SVG), video, audio and
 * documents. Chat only accepts raster images, PDF and Markdown, so both direct
 * uploads and selections from the shared MediaPickerModal pass this check.
 */
export function isAllowedAiAttachment(filename: string, mimeType: string): boolean {
  const type = (mimeType.split(';')[0] ?? '').trim().toLowerCase();
  if (ALLOWED_AI_ATTACHMENT_TYPES.has(type)) return true;
  return MARKDOWN_ATTACHMENT_FILE.test(filename) && MARKDOWN_ATTACHMENT_BROWSER_TYPES.has(type);
}
