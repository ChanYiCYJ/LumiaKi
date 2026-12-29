import { describe, expect, it } from 'vitest';

import {
  buildToc,
  estimateReadingMinutes,
  extractPlainText,
  isEditorState,
  textToSlug,
} from '@/lib/content/lexical';

function text(value: string) {
  return { type: 'text', text: value, format: 0, detail: 0, mode: 'normal', style: '', version: 1 };
}

function paragraph(...children: unknown[]) {
  return { type: 'paragraph', children, format: '', indent: 0, direction: 'ltr', version: 1 };
}

function heading(tag: string, value: string) {
  return { type: 'heading', tag, children: [text(value)], format: '', indent: 0, direction: 'ltr', version: 1 };
}

function state(children: unknown[]) {
  return {
    root: { type: 'root', children, direction: 'ltr', format: '', indent: 0, version: 1 },
  } as any;
}

describe('Lexical content helpers', () => {
  it('builds stable heading ids with duplicate suffixes', () => {
    const doc = state([
      heading('h2', '开始之前'),
      paragraph(text('intro')),
      heading('h2', '开始之前'),
      heading('h3', 'Deep Work & Notes'),
      heading('h4', 'H5 ignored'),
      heading('h5', 'Too deep'),
    ]);
    const toc = buildToc(doc);
    expect(toc.map((entry) => entry.id)).toEqual(['开始之前', '开始之前-1', 'deep-work-notes', 'h5-ignored']);
    expect(toc.map((entry) => entry.level)).toEqual([2, 2, 3, 4]);
  });

  it('matches Haklex heading slug rules', () => {
    expect(textToSlug('Hello World')).toBe('hello-world');
    expect(textToSlug('A_B 你好！')).toBe('a-b-你好！');
    expect(textToSlug('---')).toBe('');
  });

  it('extracts readable text from rich decorator nodes', () => {
    const doc = state([
      paragraph(text('第一段 '), { type: 'link', url: '/x', children: [text('链接')], version: 1 }),
      {
        type: 'alert-quote',
        alertType: 'note',
        content: { root: { type: 'root', children: [paragraph(text('提示内容'))], version: 1 } },
        version: 1,
      },
      { type: 'code-block', language: 'ts', code: 'const x = 1', version: 1 },
      { type: 'image', src: '/x.png', altText: '示意图', caption: '图注', version: 1 },
      {
        type: 'details',
        summary: '展开',
        open: false,
        children: [paragraph(text('折叠内容'))],
        version: 1,
      },
    ]);
    const plain = extractPlainText(doc);
    expect(plain).toContain('第一段 链接');
    expect(plain).toContain('提示内容');
    expect(plain).toContain('const x = 1');
    expect(plain).toContain('图注');
    expect(plain).toContain('展开');
    expect(plain).toContain('折叠内容');
  });

  it('rejects malformed editor states', () => {
    expect(isEditorState(null)).toBe(false);
    expect(isEditorState({ root: { type: 'root', children: [] } })).toBe(true);
    expect(isEditorState({ root: { type: 'paragraph', children: [] } })).toBe(false);
  });

  it('estimates reading time for mixed Chinese and English text', () => {
    expect(estimateReadingMinutes('你好世界')).toBe(1);
    expect(estimateReadingMinutes('中文'.repeat(700))).toBe(5);
    expect(estimateReadingMinutes('word '.repeat(500))).toBe(3);
  });
});
