import { describe, expect, it } from 'vitest';
import { TestD1 } from './helpers/sqlite-d1';
import { MediaRepository } from '@/server/db/media-repository';
import { MediaReferenceService } from '@/server/services/media-reference-service';
import {
  MediaService,
  contentMatchesMimeType,
  detectImageDimensions,
  isMarkdownFile,
  normalizeUploadMime,
  sanitizeSvg,
} from '@/server/services/media-service';

interface StoredObject {
  bytes: Uint8Array;
  httpMetadata?: { contentType?: string; cacheControl?: string };
  customMetadata?: Record<string, string>;
}

class FakeR2 {
  readonly objects = new Map<string, StoredObject>();
  readonly deletedKeys: string[] = [];
  failDelete = false;

  async put(
    key: string,
    value: ArrayBuffer | Uint8Array,
    options?: {
      httpMetadata?: { contentType?: string; cacheControl?: string };
      customMetadata?: Record<string, string>;
    },
  ): Promise<void> {
    this.objects.set(key, {
      bytes: value instanceof Uint8Array ? value.slice() : new Uint8Array(value).slice(),
      ...(options?.httpMetadata ? { httpMetadata: options.httpMetadata } : {}),
      ...(options?.customMetadata ? { customMetadata: options.customMetadata } : {}),
    });
  }

  async get(
    key: string,
    options?: { range?: { offset: number; length?: number } },
  ): Promise<{
    body: ReadableStream;
    size: number;
    httpEtag: string;
    httpMetadata?: { contentType?: string; cacheControl?: string };
    arrayBuffer(): Promise<ArrayBuffer>;
  } | null> {
    const stored = this.objects.get(key);
    if (!stored) return null;
    const start = options?.range?.offset ?? 0;
    const end =
      options?.range !== undefined
        ? options.range.length !== undefined
          ? start + options.range.length
          : stored.bytes.byteLength
        : stored.bytes.byteLength;
    const slice = stored.bytes.slice(start, end);
    const buffer = slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
    return {
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(slice.slice());
          controller.close();
        },
      }),
      size: slice.byteLength,
      httpEtag: `"etag-${key}"`,
      ...(stored.httpMetadata ? { httpMetadata: stored.httpMetadata } : {}),
      async arrayBuffer() {
        return buffer.slice(0);
      },
    };
  }

  async delete(key: string): Promise<void> {
    if (this.failDelete) throw new Error('delete failed');
    this.deletedKeys.push(key);
    this.objects.delete(key);
  }
}

function makeService() {
  const db = new TestD1();
  db.database
    .prepare(
      `INSERT INTO users (id, email, name, role, password_hash, password_salt, password_iterations, created_at, updated_at)
       VALUES (?, ?, ?, 'admin', 'hash', 'salt', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    )
    .run('user-1', 'test@example.com', 'Tester');
  const r2 = new FakeR2();
  const repo = new MediaRepository(db as unknown as D1Database);
  const env = { MEDIA: r2 } as unknown as Cloudflare.Env;
  const references = new MediaReferenceService(db as unknown as D1Database);
  return { db, r2, repo, references, service: new MediaService(repo, env, references) };
}

function markdownFile(name: string, content: string, type = ''): File {
  return new File([content], name, { type });
}

function pngBytes(width: number, height: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function pngFile(name: string, width = 640, height = 480): File {
  return new File([pngBytes(width, height)], name, { type: 'image/png' });
}

function webpThumbBytes(): Uint8Array<ArrayBuffer> {
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x04, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  ]);
}

function jpegThumbBytes(): Uint8Array<ArrayBuffer> {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
}

describe('media upload type validation', () => {
  it('normalizes browser-reported MIME variants by extension', () => {
    expect(normalizeUploadMime('notes.md', '')).toBe('text/markdown');
    expect(normalizeUploadMime('notes.md', 'text/plain')).toBe('text/markdown');
    expect(normalizeUploadMime('notes.markdown', 'application/octet-stream')).toBe('text/markdown');
    expect(normalizeUploadMime('notes.md', 'text/x-markdown')).toBe('text/markdown');
    expect(normalizeUploadMime('notes.md', 'text/markdown; charset=utf-8')).toBe('text/markdown');
    expect(normalizeUploadMime('photo.png', 'image/png')).toBe('image/png');
    expect(normalizeUploadMime('photo.jpg', 'image/jpeg')).toBe('image/jpeg');
    expect(normalizeUploadMime('logo.svg', 'image/svg+xml')).toBe('image/svg+xml');
    expect(normalizeUploadMime('logo.svg', 'text/plain')).toBe('image/svg+xml');
    expect(normalizeUploadMime('clip.mp4', 'video/mp4')).toBe('video/mp4');
    expect(normalizeUploadMime('clip.webm', '')).toBe('video/webm');
    expect(normalizeUploadMime('voice.m4a', 'audio/x-m4a')).toBe('audio/mp4');
    expect(normalizeUploadMime('voice.mp3', 'audio/mp3')).toBe('audio/mpeg');
    expect(normalizeUploadMime('track.ogg', 'audio/ogg')).toBe('audio/ogg');
    expect(normalizeUploadMime('track.oga', '')).toBe('audio/ogg');
  });

  it('rejects unsafe or misleading uploads', () => {
    expect(normalizeUploadMime('notes.md', 'text/html')).toBeNull();
    expect(normalizeUploadMime('notes.md', 'image/svg+xml')).toBeNull();
    expect(normalizeUploadMime('notes.txt', 'text/plain')).toBeNull();
    expect(normalizeUploadMime('notes.txt', 'text/markdown')).toBeNull();
    expect(normalizeUploadMime('logo.svg', 'text/html')).toBeNull();
    expect(normalizeUploadMime('page.pdf', 'application/pdf')).toBe('application/pdf');
    expect(normalizeUploadMime('payload.html', 'text/html')).toBeNull();
    expect(normalizeUploadMime('script.js', 'text/javascript')).toBeNull();
  });

  it('validates real file signatures against declared MIME types', () => {
    expect(contentMatchesMimeType(pngBytes(10, 10), 'image/png')).toBe(true);
    expect(contentMatchesMimeType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg')).toBe(true);
    expect(contentMatchesMimeType(new TextEncoder().encode('GIF89a......'), 'image/gif')).toBe(true);
    expect(contentMatchesMimeType(webpThumbBytes(), 'image/webp')).toBe(true);
    expect(
      contentMatchesMimeType(
        new TextEncoder().encode('\u0000\u0000\u0000\u001cftypavif'),
        'image/avif',
      ),
    ).toBe(true);
    expect(contentMatchesMimeType(new TextEncoder().encode('\u0000\u0000\u0000\u0018ftypisom'), 'video/mp4')).toBe(true);
    expect(contentMatchesMimeType(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), 'video/webm')).toBe(true);
    expect(contentMatchesMimeType(new TextEncoder().encode('OggS....'), 'audio/ogg')).toBe(true);
    expect(contentMatchesMimeType(new TextEncoder().encode('ID3....'), 'audio/mpeg')).toBe(true);
    expect(contentMatchesMimeType(new TextEncoder().encode('RIFF....WAVE'), 'audio/wav')).toBe(true);
    expect(contentMatchesMimeType(new TextEncoder().encode('fLaC....'), 'audio/flac')).toBe(true);
    expect(contentMatchesMimeType(new TextEncoder().encode('%PDF-1.7'), 'application/pdf')).toBe(true);
    expect(contentMatchesMimeType(new TextEncoder().encode('# Notes'), 'text/markdown')).toBe(true);

    // Spoofed HTML bytes must not pass as images, video or audio.
    const html = new TextEncoder().encode('<html><script>alert(1)</script></html>');
    expect(contentMatchesMimeType(html, 'image/png')).toBe(false);
    expect(contentMatchesMimeType(html, 'image/jpeg')).toBe(false);
    expect(contentMatchesMimeType(html, 'image/webp')).toBe(false);
    expect(contentMatchesMimeType(html, 'video/mp4')).toBe(false);
    expect(contentMatchesMimeType(html, 'audio/mpeg')).toBe(false);
    expect(contentMatchesMimeType(html, 'application/pdf')).toBe(false);
  });

  it('rejects uploads whose bytes do not match the declared type', async () => {
    const { service } = makeService();
    await expect(
      service.upload({
        file: new File(['<html><script>alert(1)</script></html>'], 'spoofed.png', {
          type: 'image/png',
        }),
        uploadedBy: 'user-1',
      }),
    ).rejects.toThrow(/内容与类型不匹配/);
    await expect(
      service.upload({
        file: new File(['not a video'], 'spoofed.mp4', { type: 'video/mp4' }),
        uploadedBy: 'user-1',
      }),
    ).rejects.toThrow(/内容与类型不匹配/);
    await expect(
      service.upload({
        file: new File(['not a sound'], 'spoofed.mp3', { type: 'audio/mpeg' }),
        uploadedBy: 'user-1',
      }),
    ).rejects.toThrow(/内容与类型不匹配/);
    await expect(
      service.uploadAsset({
        file: pngFile('cover.png', 10, 10),
        thumbnail: new File(['<html>fake</html>'], 'thumb.webp', { type: 'image/webp' }),
        uploadedBy: 'user-1',
      }),
    ).rejects.toThrow(/缩略图内容无效/);
  });

  it('detects only markdown rows for content extraction', () => {
    expect(isMarkdownFile('notes.md', 'text/markdown')).toBe(true);
    expect(isMarkdownFile('notes.md', 'text/plain')).toBe(true);
    expect(isMarkdownFile('notes.md', '')).toBe(true);
    expect(isMarkdownFile('notes.md', 'text/html')).toBe(false);
    expect(isMarkdownFile('notes.txt', 'text/plain')).toBe(false);
    expect(isMarkdownFile('photo.png', 'image/png')).toBe(false);
  });
});

describe('image dimensions and SVG sanitization', () => {
  it('reads PNG dimensions from the IHDR header', () => {
    expect(detectImageDimensions(pngBytes(1280, 720), 'image/png')).toEqual({
      width: 1280,
      height: 720,
    });
  });

  it('strips active content from SVG and keeps viewBox dimensions', () => {
    const sanitized = sanitizeSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60" onload="alert(1)">
        <script>alert(1)</script>
        <rect width="10" height="10" onclick="alert(2)" style="fill:red" />
        <a xlink:href="javascript:alert(3)"><circle r="2" /></a>
        <image href="https://evil.example/track.png" />
        <use href="#shape" />
      </svg>`,
    );
    expect(sanitized.width).toBe(120);
    expect(sanitized.height).toBe(60);
    expect(sanitized.svg).toContain('<rect');
    expect(sanitized.svg).toContain('href="#shape"');
    expect(sanitized.svg).not.toContain('<script');
    expect(sanitized.svg).not.toContain('onload');
    expect(sanitized.svg).not.toContain('onclick');
    expect(sanitized.svg).not.toContain('javascript:');
    expect(sanitized.svg).not.toContain('evil.example');
  });

  it('rejects non-SVG documents', () => {
    expect(() => sanitizeSvg('<html><body>nope</body></html>')).toThrow(/SVG/);
  });
});

describe('MediaService markdown handling', () => {
  it('stores markdown with normalized metadata and reads bounded plain text', async () => {
    const { r2, repo, service } = makeService();
    const uploaded = await service.upload({
      file: markdownFile('notes.md', '# 标题\n\n正文内容', ''),
      uploadedBy: 'user-1',
    });

    expect(uploaded.mimeType).toBe('text/markdown');
    expect(uploaded.filename).toBe('notes.md');
    expect(uploaded.url).toBe(`/api/media/${uploaded.id}/content`);
    expect(uploaded.kind).toBe('document');

    const row = await repo.getById(uploaded.id);
    expect(row?.mimeType).toBe('text/markdown');
    expect(row?.r2Key.endsWith('.md')).toBe(true);
    const stored = r2.objects.get(row!.r2Key);
    expect(stored?.httpMetadata?.contentType).toBe('text/markdown');

    const full = await service.readText(uploaded.id, 1024);
    expect(full).toEqual({ text: '# 标题\n\n正文内容', truncated: false });

    const partial = await service.readText(uploaded.id, 4);
    expect(partial?.truncated).toBe(true);
    expect(partial?.text.length).toBeLessThanOrEqual(4);

    const object = await service.getObject(uploaded.id);
    expect(object?.filename).toBe('notes.md');
    expect(object?.contentType).toBe('text/markdown');
    expect(object?.etag).toBe(`"etag-${row!.r2Key}"`);
  });

  it('accepts .markdown uploaded as generic text and rejects invalid types', async () => {
    const { service } = makeService();
    const uploaded = await service.upload({
      file: markdownFile('README.markdown', '# Readme', 'text/plain; charset=utf-8'),
      uploadedBy: 'user-1',
    });
    expect(uploaded.mimeType).toBe('text/markdown');

    await expect(
      service.upload({
        file: markdownFile('evil.md', '<script>alert(1)</script>', 'text/html'),
        uploadedBy: 'user-1',
      }),
    ).rejects.toThrow(/Markdown/);
    await expect(
      service.upload({
        file: markdownFile('notes.txt', 'plain text', 'text/plain'),
        uploadedBy: 'user-1',
      }),
    ).rejects.toThrow(/只允许/);
    await expect(
      service.upload({
        file: markdownFile('payload.html', '<script>alert(1)</script>', 'text/html'),
        uploadedBy: 'user-1',
      }),
    ).rejects.toThrow(/只允许/);
  });

  it('returns null when reading text for non-markdown media', async () => {
    const { service } = makeService();
    const uploaded = await service.upload({
      file: pngFile('pixel.png', 1, 1),
      uploadedBy: 'user-1',
    });
    expect(await service.readText(uploaded.id, 128)).toBeNull();
  });
});

describe('MediaService library features', () => {
  it('sanitizes SVG uploads and records dimensions', async () => {
    const { repo, r2, service } = makeService();
    const uploaded = await service.upload({
      file: new File(
        [
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 32" onload="alert(1)"><script>alert(2)</script><rect width="8" height="8"/></svg>',
        ],
        'icon.svg',
        { type: 'image/svg+xml' },
      ),
      uploadedBy: 'user-1',
    });
    expect(uploaded.mimeType).toBe('image/svg+xml');
    expect(uploaded.kind).toBe('image');
    expect(uploaded.width).toBe(64);
    expect(uploaded.height).toBe(32);
    const row = await repo.getById(uploaded.id);
    const stored = r2.objects.get(row!.r2Key);
    const text = new TextDecoder().decode(stored!.bytes);
    expect(stored?.httpMetadata?.contentType).toBe('image/svg+xml');
    expect(text).not.toContain('<script');
    expect(text).not.toContain('onload');
    expect(text).toContain('<rect');
  });

  it('detects PNG dimensions, generates thumbnail URL, deduplicates identical bytes and updates metadata', async () => {
    const { r2, repo, service } = makeService();
    const first = await service.uploadAsset({
      file: pngFile('cover.png', 800, 450),
      thumbnail: new File([webpThumbBytes()], 'thumb.webp', { type: 'image/webp' }),
      altText: '  封面图  ',
      description: '文章封面',
      category: 'cover',
      tags: ['封面', '封面', '#Blog'],
      uploadedBy: 'user-1',
    });
    expect(first.deduplicated).toBe(false);
    expect(first.media.width).toBe(800);
    expect(first.media.height).toBe(450);
    expect(first.media.altText).toBe('封面图');
    expect(first.media.category).toBe('cover');
    expect(first.media.tags).toEqual(['封面', 'Blog']);
    expect(first.media.thumbnailUrl).toBe(`/api/media/${first.media.id}/thumb`);
    expect(first.media.usageCount).toBe(0);
    const objectCount = r2.objects.size;
    expect(objectCount).toBe(2);

    const second = await service.uploadAsset({
      file: pngFile('cover-copy.png', 800, 450),
      uploadedBy: 'user-1',
    });
    expect(second.deduplicated).toBe(true);
    expect(second.media.id).toBe(first.media.id);
    expect(r2.objects.size).toBe(objectCount);

    const updated = await service.updateMetadata(first.media.id, {
      filename: 'hero-cover',
      altText: null,
      description: '新的描述',
      category: 'article',
      tags: ['新标签'],
    });
    expect(updated?.filename).toBe('hero-cover.png');
    expect(updated?.altText).toBeNull();
    expect(updated?.description).toBe('新的描述');
    expect(updated?.category).toBe('article');
    expect(updated?.tags).toEqual(['新标签']);
    expect((await repo.getById(first.media.id))?.originalFilename).toBe('cover.png');

    const listed = await service.queryMedia({ query: '新的描述', tag: '新标签', limit: 20 });
    expect(listed.media.map((item) => item.id)).toEqual([first.media.id]);
    expect(listed.facets.counts.image).toBe(1);
    expect(listed.facets.categories).toContainEqual({ name: 'article', count: 1 });

    const byKind = await service.queryMedia({ kind: 'video', limit: 20 });
    expect(byKind.media).toHaveLength(0);
    expect(byKind.facets.total).toBe(1);
  });

  it('reads byte ranges and returns thumbnail objects', async () => {
    const { service } = makeService();
    const file = pngFile('range.png', 10, 10);
    const uploaded = await service.uploadAsset({
      file,
      thumbnail: new File([jpegThumbBytes()], 'poster.jpg', { type: 'image/jpeg' }),
      uploadedBy: 'user-1',
    });
    const partial = await service.getObject(uploaded.media.id, { range: { offset: 4, length: 8 } });
    expect(partial?.size).toBe(8);
    expect(partial?.totalSize).toBe(33);
    const buffer = await new Response(partial!.body).arrayBuffer();
    expect([...new Uint8Array(buffer)]).toEqual(Array.from(pngBytes(10, 10).slice(4, 12)));

    const thumb = await service.getThumbnail(uploaded.media.id);
    expect(thumb?.contentType).toBe('image/jpeg');
    expect([...new Uint8Array(await new Response(thumb!.body).arrayBuffer())]).toEqual(
      Array.from(jpegThumbBytes()),
    );
  });

  it('replaces file content while keeping id, URL and metadata, and cleans up old R2 objects', async () => {
    const { r2, repo, service } = makeService();
    const original = await service.uploadAsset({
      file: pngFile('banner.png', 320, 180),
      altText: '保留说明',
      category: 'cover',
      tags: ['旧'],
      uploadedBy: 'user-1',
    });
    const oldRow = await repo.getById(original.media.id);
    const oldKey = oldRow!.r2Key;
    expect(oldRow?.checksum).toBeTruthy();

    const replaced = await service.replaceMedia(original.media.id, {
      file: pngFile('banner-new.png', 640, 360),
      thumbnail: new File([webpThumbBytes()], 'poster.webp', { type: 'image/webp' }),
      uploadedBy: 'user-1',
    });
    expect(replaced).not.toBeNull();
    expect(replaced?.media.id).toBe(original.media.id);
    expect(replaced?.media.url).toBe(original.media.url);
    expect(replaced?.media.filename).toBe('banner-new.png');
    expect(replaced?.media.width).toBe(640);
    expect(replaced?.media.height).toBe(360);
    expect(replaced?.media.altText).toBe('保留说明');
    expect(replaced?.media.category).toBe('cover');
    expect(replaced?.media.tags).toEqual(['旧']);
    expect(replaced?.media.thumbnailUrl).toBe(`/api/media/${original.media.id}/thumb`);

    const newRow = await repo.getById(original.media.id);
    expect(newRow?.r2Key).not.toBe(oldKey);
    expect(newRow?.checksum).not.toBe(oldRow?.checksum);
    expect(r2.objects.has(oldKey)).toBe(false);

    const updatedObject = await service.getObject(original.media.id);
    const bodyBytes = new Uint8Array(await new Response(updatedObject!.body).arrayBuffer());
    expect(bodyBytes.length).toBe(33);
    expect(await service.replaceMedia('missing-media', { file: pngFile('x.png'), uploadedBy: 'user-1' })).toBeNull();
  });

  it('tracks references across posts, pages, settings, avatars and messages and blocks unsafe deletes', async () => {
    const { db, r2, repo, references, service } = makeService();
    const uploaded = await service.uploadAsset({
      file: pngFile('used.png', 60, 40),
      uploadedBy: 'user-1',
    });
    const mediaId = uploaded.media.id;
    const url = uploaded.media.url;

    db.database
      .prepare(
        `INSERT INTO posts (id, slug, status, current_revision_id, published_revision_id, created_at, updated_at)
         VALUES ('post-1', 'hello', 'published', 'rev-1', 'rev-1', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();
    db.database
      .prepare(
        `INSERT INTO post_revisions (id, post_id, version, title, lexical_state_json, litexml, markdown, metadata_json, status, created_at)
         VALUES ('rev-1', 'post-1', 1, 'Hello Post', ?, ?, '', ?, 'published', '2026-01-01T00:00:00.000Z')`,
      )
      .run(
        JSON.stringify({ root: { children: [{ src: url }] } }),
        `<doc><image src="${url}" /></doc>`,
        JSON.stringify({ coverImage: url }),
      );

    db.database
      .prepare(
        `INSERT INTO pages (id, slug, status, current_revision_id, published_revision_id, created_at, updated_at)
         VALUES ('page-1', 'about', 'published', 'prev-1', 'prev-1', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();
    db.database
      .prepare(
        `INSERT INTO page_revisions (id, page_id, version, title, schema_json, status, created_at)
         VALUES ('prev-1', 'page-1', 1, 'About Page', ?, 'published', '2026-01-01T00:00:00.000Z')`,
      )
      .run(
        JSON.stringify({
          version: 1,
          title: 'About Page',
          sections: [
            { type: 'hero', title: '首屏标题', imageUrl: url },
            { type: 'cardList', cards: [{ title: '卡片', imageUrl: url }] },
          ],
        }),
      );

    db.database
      .prepare(
        `INSERT INTO site_settings (key, value_json, updated_at) VALUES ('logoUrl', ?, '2026-01-01T00:00:00.000Z')
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      )
      .run(JSON.stringify(url));
    db.database.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(url, 'user-1');
    db.database
      .prepare(
        `INSERT INTO conversations (id, user_id, title, created_at, updated_at)
         VALUES ('conv-1', 'user-1', '封面讨论', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();
    db.database
      .prepare(
        `INSERT INTO messages (id, conversation_id, role, content, attachments_json, created_at)
         VALUES ('msg-1', 'conv-1', 'user', '看看这张图', ?, '2026-01-01T00:00:00.000Z')`,
      )
      .run(JSON.stringify([{ id: mediaId, filename: 'used.png', mimeType: 'image/png', size: 33, url, altText: null }]));

    const refs = await references.findForMedia(mediaId);
    expect([...new Set(refs.map((ref) => ref.type))].sort()).toEqual([
      'message',
      'page',
      'post',
      'setting',
      'user',
    ]);
    expect(refs.find((ref) => ref.type === 'post' && ref.field === 'metadata.coverImage')?.fieldLabel).toBe('文章封面');
    expect(refs.find((ref) => ref.type === 'post' && ref.field === 'content')?.fieldLabel).toBe('文章正文');
    const pageRefs = refs.filter((ref) => ref.type === 'page');
    expect(pageRefs).toHaveLength(2);
    expect(pageRefs.some((ref) => ref.fieldLabel === '首屏标题 · 图片')).toBe(true);
    expect(pageRefs.some((ref) => ref.fieldLabel === '卡片列表 · 图片')).toBe(true);
    expect(refs.find((ref) => ref.type === 'setting')?.fieldLabel).toBe('站点 Logo');

    const detail = await service.getMediaDetail(mediaId);
    expect(detail?.usageCount).toBe(refs.length);
    expect(detail?.references?.length).toBe(refs.length);

    const listed = await service.queryMedia({ limit: 10 });
    expect(listed.media[0]?.usageCount).toBe(refs.length);

    await expect(service.deleteMediaChecked(mediaId)).rejects.toMatchObject({
      status: 409,
      code: 'MEDIA_IN_USE',
    });
    expect(await repo.getById(mediaId)).not.toBeNull();

    const keyBefore = (await repo.getById(mediaId))!.r2Key;
    expect(await service.deleteMediaChecked(mediaId, { force: true })).toBe(true);
    expect(await repo.getById(mediaId)).toBeNull();
    expect(r2.objects.has(keyBefore)).toBe(false);
  });

  it('tracks media gallery/showcase sections and profile/home settings references', async () => {
    const { db, service } = makeService();
    const uploaded = await service.uploadAsset({
      file: pngFile('gallery.png', 320, 180),
      uploadedBy: 'user-1',
    });
    const mediaId = uploaded.media.id;
    const url = uploaded.media.url;

    db.database
      .prepare(
        `INSERT INTO pages (id, slug, status, current_revision_id, published_revision_id, created_at, updated_at)
         VALUES ('page-media', 'portfolio', 'published', 'prev-media', 'prev-media', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();
    db.database
      .prepare(
        `INSERT INTO page_revisions (id, page_id, version, title, schema_json, status, created_at)
         VALUES ('prev-media', 'page-media', 1, 'Portfolio', ?, 'published', '2026-01-01T00:00:00.000Z')`,
      )
      .run(
        JSON.stringify({
          version: 1,
          title: 'Portfolio',
          sections: [
            { type: 'hero', heading: 'Portfolio', backgroundImage: url },
            {
              type: 'mediaGallery',
              title: '图集',
              layout: 'grid',
              items: [{ type: 'image', src: url, mediaId, alt: 'Work' }],
            },
            {
              type: 'mediaShowcase',
              title: '作品展示',
              items: [{ title: 'Project', mediaType: 'image', src: url }],
            },
          ],
        }),
      );
    for (const key of ['homeHeroImage', 'homeBackgroundImage', 'authorAvatar', 'shareImage']) {
      db.database
        .prepare(
          `INSERT INTO site_settings (key, value_json, updated_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z')
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
        )
        .run(key, JSON.stringify(url));
    }

    const refs = await service.getMediaDetail(mediaId).then((detail) => detail?.references ?? []);
    const pageLabels = refs.filter((ref) => ref.type === 'page').map((ref) => ref.fieldLabel);
    expect(pageLabels).toContain('首屏 · 背景图');
    expect(pageLabels).toContain('图集 · 媒体');
    expect(pageLabels).toContain('作品展示 · 媒体');
    const settingLabels = refs.filter((ref) => ref.type === 'setting').map((ref) => ref.fieldLabel);
    expect(settingLabels).toEqual(
      expect.arrayContaining(['首页主视觉', '首页背景', '站点作者头像', '分享图']),
    );
    expect(refs.filter((ref) => ref.type === 'setting')).toHaveLength(4);

    await expect(service.deleteMediaChecked(mediaId)).rejects.toMatchObject({
      status: 409,
      code: 'MEDIA_IN_USE',
    });
  });

  it('deletes DB rows before best-effort R2 cleanup', async () => {
    const { r2, repo, service } = makeService();
    const media = await service.upload({
      file: pngFile('cover.png', 320, 200),
      uploadedBy: 'user-1',
    });
    const row = await repo.getById(media.id);
    expect(await service.deleteMedia(media.id)).toBe(true);
    expect(await repo.getById(media.id)).toBeNull();
    expect(r2.deletedKeys).toContain(row!.r2Key);
    expect(await service.deleteMedia(media.id)).toBe(false);

    const failing = await service.upload({
      file: pngFile('fallback.png', 10, 10),
      uploadedBy: 'user-1',
    });
    r2.failDelete = true;
    expect(await service.deleteMedia(failing.id)).toBe(true);
    expect(await repo.getById(failing.id)).toBeNull();
  });
});
