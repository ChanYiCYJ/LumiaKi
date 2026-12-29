import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import MarkdownMessage from '@/components/admin/ai/MarkdownMessage';

describe('assistant Markdown renderer', () => {
  it('renders rich blocks safely as React elements', () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownMessage, {
        content: [
          '## 结果',
          '',
          '正文包含 **粗体**、`code` 与 [链接](https://example.com)。',
          '',
          '![封面](/api/media/one/content)',
          '',
          '```ts',
          'const answer = 42;',
          '```',
          '',
          '| 项目 | 值 |',
          '| --- | --- |',
          '| 标题 | <script>alert(1)</script> |',
        ].join('\n'),
      }),
    );
    expect(html).toContain('<h2>结果</h2>');
    expect(html).toContain('<strong>粗体</strong>');
    expect(html).toContain('class="ai-md-inline-code"');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('<img alt="封面" class="ai-md-image"');
    expect(html).toContain('const answer = 42;');
    expect(html).toContain('<table>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  it('does not emit unsafe links or images', () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownMessage, {
        content: [
          '[危险链接](javascript:alert(1))',
          '',
          '![危险图片](data:image/png;base64,AA)',
        ].join('\n'),
      }),
    );
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('src="data:image/png');
  });
});
