import { describe, expect, it } from 'vitest';
import {
  normalizeObsidianMarkdown,
  segmentMarkdown,
  splitFrontmatter,
  markdownToLexicalState,
} from '@/server/services/markdown-import';
import {
  API_TOKEN_PREFIX,
  bearerFromRequest,
  parseApiToken,
} from '@/server/services/api-token-service';
import { HaklexDocumentCodec } from '@/modules/editor/adapters/document-adapter';

const codec = new HaklexDocumentCodec();

describe('API token format', () => {
  it('parses lumi_<prefix>_<secret> and rejects other shapes', () => {
    const parsed = parseApiToken(`${API_TOKEN_PREFIX}_abcd1234_secretpart`);
    expect(parsed).toEqual({ prefix: 'abcd1234', secret: 'secretpart' });
    expect(parseApiToken('lumi_abcd1234_sec_ret-with_underscores')).toEqual({
      prefix: 'abcd1234',
      secret: 'sec_ret-with_underscores',
    });
    expect(parseApiToken('lumi_ab_cd12X_sec_ret-123')).toEqual({
      prefix: 'ab_cd12X',
      secret: 'sec_ret-123',
    });
    expect(parseApiToken('lumi_0123456789ab_abcdef0123456789')).toEqual({
      prefix: '0123456789ab',
      secret: 'abcdef0123456789',
    });
    expect(parseApiToken('abcd1234_secretpart')).toBeNull();
    expect(parseApiToken('lumi_abcd1234')).toBeNull();
    expect(parseApiToken('lumi__secret')).toBeNull();
    expect(parseApiToken('bearer_x_y_z')).toBeNull();
  });

  it('reads only Bearer authorization headers', () => {
    const withBearer = new Request('https://example.com/api/import/obsidian', {
      headers: { authorization: 'Bearer lumi_a_b' },
    });
    expect(bearerFromRequest(withBearer)).toBe('lumi_a_b');

    const withBasic = new Request('https://example.com/api/import/obsidian', {
      headers: { authorization: 'Basic abc' },
    });
    expect(bearerFromRequest(withBasic)).toBeNull();
    expect(bearerFromRequest(new Request('https://example.com/'))).toBeNull();
  });
});

describe('Obsidian frontmatter', () => {
  it('reads scalars, inline arrays and block lists', () => {
    const { data, body } = splitFrontmatter(
      [
        '---',
        'title: "我的笔记"',
        'slug: my-note',
        'draft: false',
        'tags: [a, b]',
        'categories:',
        '  - 随笔',
        '  - 技术',
        '---',
        '# 我的笔记',
        '',
        '正文',
      ].join('\n'),
    );
    expect(data.title).toBe('我的笔记');
    expect(data.slug).toBe('my-note');
    expect(data.draft).toBe(false);
    expect(data.tags).toEqual(['a', 'b']);
    expect(data.categories).toEqual(['随笔', '技术']);
    expect(body.startsWith('# 我的笔记')).toBe(true);
  });

  it('leaves documents without frontmatter untouched', () => {
    const { data, body } = splitFrontmatter('# 标题\n\n内容');
    expect(data).toEqual({});
    expect(body).toBe('# 标题\n\n内容');
  });
});

describe('Obsidian syntax normalization', () => {
  it('maps embeds to media URLs and warns when an attachment is missing', () => {
    const { markdown, warnings } = normalizeObsidianMarkdown(
      '前文\n\n![[images/a.png]]\n\n![[b.png]]\n',
      { 'images/a.png': '/api/media/1/content' },
    );
    expect(markdown).toContain('![a.png](/api/media/1/content)');
    expect(markdown).toContain('[附件缺失: b.png]');
    expect(warnings.map((warning) => warning.code)).toEqual(['image_missing']);
  });

  it('downgrades wikilinks, callouts and comments', () => {
    const { markdown, warnings } = normalizeObsidianMarkdown(
      ['%%草稿备注%%', '> [!note] 小标题', '> 内容', '', '参见 [[另一篇|那篇文章]] 与 [[直达]]'].join('\n'),
    );
    expect(markdown).not.toContain('草稿备注');
    expect(markdown).toContain('> **小标题**');
    expect(markdown).toContain('那篇文章');
    expect(markdown).toContain('直达');
    expect(markdown).not.toContain('[[');
    expect(warnings.map((warning) => warning.code)).toContain('callout_downgraded');
  });

  it('never rewrites fenced code blocks', () => {
    const source = ['```md', '![[a.png]]', '[[链接]]', '%%注释%%', '```'].join('\n');
    const { markdown, warnings } = normalizeObsidianMarkdown(source, {});
    expect(markdown).toBe(source);
    expect(warnings).toEqual([]);
  });
});

describe('Markdown segmentation', () => {
  it('separates standalone image lines from markdown blocks', () => {
    const segments = segmentMarkdown('# 标题\n\n![图](https://a/b.png)\n\n正文');
    expect(segments[0]?.kind).toBe('markdown');
    expect(segments[0]?.kind === 'markdown' ? segments[0].text.trim() : '').toBe('# 标题');
    expect(segments[1]).toEqual({ kind: 'image', alt: '图', src: 'https://a/b.png' });
    expect(segments[2]?.kind).toBe('markdown');
    expect(segments[2]?.kind === 'markdown' ? segments[2].text.trim() : '').toBe('正文');
  });

  it('keeps image-like lines inside fenced code as code', () => {
    const segments = segmentMarkdown(['```md', '![图](https://a/b.png)', '```'].join('\n'));
    expect(segments).toHaveLength(1);
    expect(segments[0]?.kind).toBe('markdown');
  });
});

describe('Markdown → Lexical → LiteXML', () => {
  it('produces heading, list, code block and image nodes', async () => {
    const lexical = await markdownToLexicalState(
      [
        '# 标题',
        '',
        '正文 **粗体** 与 [链接](https://example.com)',
        '',
        '- 一',
        '- 二',
        '',
        '![封面](/api/media/1/content)',
        '',
        '```js',
        'console.log(1)',
        '```',
      ].join('\n'),
    );
    const litexml = await codec.lexicalToLitexml(lexical);
    expect(litexml).toContain('<h1>标题</h1>');
    expect(litexml).toContain('<ul>');
    expect(litexml).toContain('<img');
    expect(litexml).toContain('/api/media/1/content');
    expect(litexml).toContain('<codeblock');
    await expect(codec.validateLitexml(litexml)).resolves.toBeUndefined();
  });

  it('rejects empty markdown', async () => {
    await expect(markdownToLexicalState('   \n\n  ')).rejects.toThrow();
  });
});
