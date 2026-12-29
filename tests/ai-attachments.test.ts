import { describe, expect, it } from 'vitest';
import { isAllowedAiAttachment } from '@/lib/ai-attachments';

describe('AI chat attachment allow-list', () => {
  it('accepts the image types, PDF and Markdown supported by the chat composer', () => {
    expect(isAllowedAiAttachment('photo.png', 'image/png')).toBe(true);
    expect(isAllowedAiAttachment('photo.jpg', 'image/jpeg')).toBe(true);
    expect(isAllowedAiAttachment('photo.webp', 'image/webp')).toBe(true);
    expect(isAllowedAiAttachment('animation.gif', 'image/gif')).toBe(true);
    expect(isAllowedAiAttachment('photo.avif', 'image/avif')).toBe(true);
    expect(isAllowedAiAttachment('paper.pdf', 'application/pdf')).toBe(true);
    expect(isAllowedAiAttachment('notes.md', 'text/markdown')).toBe(true);
    expect(isAllowedAiAttachment('notes.markdown', 'text/x-markdown; charset=utf-8')).toBe(true);
  });

  it('handles Windows browsers that report text/plain or an empty MIME for Markdown files', () => {
    expect(isAllowedAiAttachment('notes.md', 'text/plain')).toBe(true);
    expect(isAllowedAiAttachment('notes.md', '')).toBe(true);
    expect(isAllowedAiAttachment('notes.md', 'application/octet-stream')).toBe(true);
    expect(isAllowedAiAttachment('notes.md', 'text/html')).toBe(false);
  });

  it('rejects media-library kinds the chat context does not support', () => {
    expect(isAllowedAiAttachment('icon.svg', 'image/svg+xml')).toBe(false);
    expect(isAllowedAiAttachment('movie.mp4', 'video/mp4')).toBe(false);
    expect(isAllowedAiAttachment('voice.mp3', 'audio/mpeg')).toBe(false);
    expect(isAllowedAiAttachment('notes.txt', 'text/plain')).toBe(false);
    expect(isAllowedAiAttachment('archive.zip', 'application/zip')).toBe(false);
  });
});
