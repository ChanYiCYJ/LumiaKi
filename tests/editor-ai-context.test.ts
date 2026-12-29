import type {
  CapturedSelection,
  ReviewBatch,
  ReviewEntry,
  ReviewState,
} from '@haklex/rich-agent-core';
import type { SerializedEditorState } from 'lexical';
import { describe, expect, it } from 'vitest';
import {
  buildArticleAiContext,
  buildArticleStarterPrompts,
  buildArticleSystemPrompt,
  countPendingReviewBatches,
  describeReviewEntry,
  describeSelection,
  formatArticleStatusLabel,
  reviewEntryStatusLabel,
  splitArticleTags,
  summarizeReviewBatch,
} from '@/modules/editor/ai/article-ai-context';

function docWithText(text: string): SerializedEditorState {
  return {
    root: {
      type: 'root',
      format: '',
      indent: 0,
      version: 1,
      direction: 'ltr',
      children: [
        {
          type: 'paragraph',
          format: '',
          indent: 0,
          version: 1,
          direction: 'ltr',
          textFormat: 0,
          textStyle: '',
          children: [
            {
              type: 'text',
              text,
              format: 0,
              detail: 0,
              mode: 'normal',
              style: '',
              version: 1,
            },
          ],
        },
      ],
    },
  } as unknown as SerializedEditorState;
}

const textSelection: CapturedSelection = {
  type: 'text',
  text: '这是一段被选中的文字',
  anchorBlockId: 'block-1',
  anchorOffset: 0,
  focusBlockId: 'block-1',
  focusOffset: 9,
};

const blockSelection: CapturedSelection = {
  type: 'block',
  blockIds: ['block-1', 'block-2'],
};

const entry = (op: ReviewEntry['op'], status: ReviewEntry['status'] = 'pending'): ReviewEntry => ({
  id: 'entry-1',
  op,
  originalFingerprint: 'fp',
  status,
});

const batch = (
  status: ReviewBatch['status'],
  entries: ReviewEntry[] = [entry({ op: 'insert', position: { type: 'root' }, node: {} as never })],
): ReviewBatch => ({
  id: 'batch-1',
  baseRevision: 0,
  baseSnapshot: docWithText('base'),
  previewSnapshot: docWithText('next'),
  status,
  entries,
  touchedBlockIds: [],
});

describe('article AI context', () => {
  it('normalizes tags from the editor form', () => {
    expect(splitArticleTags('Astro, 笔记，astro\n写作')).toEqual(['Astro', '笔记', '写作']);
  });

  it('captures the live article state and metadata for the system prompt', () => {
    const context = buildArticleAiContext({
      title: '  写一篇关于 Workerd 的文章  ',
      slug: 'workerd-notes',
      status: 'published',
      version: 3,
      hasUnpublishedChanges: true,
      dirty: true,
      metadata: {
        category: '技术',
        tagsText: 'Cloudflare, Astro',
        excerpt: '这是一段摘要',
      },
      lexicalState: docWithText('正文内容'),
      selection: textSelection,
    });

    expect(context.title).toBe('写一篇关于 Workerd 的文章');
    expect(context.hasBody).toBe(true);
    expect(context.charCount).toBe(4);
    expect(context.blockCount).toBe(1);
    expect(context.tags).toEqual(['Cloudflare', 'Astro']);
    expect(formatArticleStatusLabel(context)).toBe('已发布（有未发布修改）');

    const prompt = buildArticleSystemPrompt(context);
    expect(prompt).toContain('标题：写一篇关于 Workerd 的文章');
    expect(prompt).toContain('当前版本 v3');
    expect(prompt).toContain('有未保存更改');
    expect(prompt).toContain('已发布（有未发布修改）');
    expect(prompt).toContain('Slug：workerd-notes');
    expect(prompt).toContain('分类：技术');
    expect(prompt).toContain('标签：Cloudflare、Astro');
    expect(prompt).toContain('正文：约 4 字，1 个内容块');
    expect(prompt).toContain('选中文本「这是一段被选中的文字」');
    expect(prompt).toContain('不要通过文档工具修改它们');
    expect(prompt).toContain('Diff Review');
    expect(prompt).toContain('等待用户在编辑器中接受或拒绝');
  });

  it('marks an empty draft and falls back to an explicit untitled label', () => {
    const context = buildArticleAiContext({
      title: '   ',
      slug: '',
      status: 'draft',
      version: 1,
      hasUnpublishedChanges: false,
      dirty: false,
      metadata: { category: '', tagsText: '', excerpt: '' },
      lexicalState: docWithText(''),
    });

    expect(context.title).toBe('未命名文章');
    expect(context.hasBody).toBe(false);
    expect(formatArticleStatusLabel(context)).toBe('草稿');
    const prompt = buildArticleSystemPrompt(context);
    expect(prompt).toContain('正文：当前为空，尚无正文');
    expect(prompt).toContain('Slug：未设置');
    expect(prompt).toContain('正文已保存');
  });

  it('describes text and block selections for the UI chip', () => {
    expect(describeSelection(null)).toBeNull();
    expect(describeSelection(textSelection)).toBe('选中文本「这是一段被选中的文字」');
    expect(describeSelection(blockSelection)).toBe('选中 2 个内容块');
    expect(describeSelection({ type: 'block', blockIds: ['block-1'] })).toBe('选中 1 个内容块');
  });

  it('switches starter prompts between empty, selection and existing body states', () => {
    const emptyPromptIds = buildArticleStarterPrompts({ hasBody: false }).map((item) => item.id);
    expect(emptyPromptIds).toEqual(['draft-body', 'outline', 'opening', 'title-directions']);

    const selectionPromptIds = buildArticleStarterPrompts({
      hasBody: true,
      selection: textSelection,
    }).map((item) => item.id);
    expect(selectionPromptIds).toEqual([
      'polish-selection',
      'expand-selection',
      'shorten-selection',
      'title-directions',
    ]);
    expect(
      buildArticleStarterPrompts({ hasBody: true, selection: textSelection })
        .filter((item) => item.requiresSelection)
        .map((item) => item.id),
    ).toEqual(['polish-selection', 'expand-selection', 'shorten-selection']);

    const bodyPromptIds = buildArticleStarterPrompts({ hasBody: true }).map((item) => item.id);
    expect(bodyPromptIds).toEqual(['continue', 'improve-opening', 'tighten', 'title-directions']);
  });

  it('summarizes review batches and entry operations', () => {
    const pending = summarizeReviewBatch(batch('pending'));
    expect(pending.pending).toBe(true);
    expect(pending.tone).toBe('pending');
    expect(pending.title).toBe('1 处正文修改等待审核');
    expect(pending.detail).toContain('不会发布');

    const orderDependent = summarizeReviewBatch(batch('order_dependent'));
    expect(orderDependent.heading).toContain('按顺序');

    const accepted = summarizeReviewBatch(batch('accepted', [entry({ op: 'replace', blockId: 'b1', node: {} as never }, 'accepted')]));
    expect(accepted.pending).toBe(false);
    expect(accepted.tone).toBe('success');
    expect(accepted.detail).toContain('自动保存为新版本');

    const rejected = summarizeReviewBatch(batch('rejected'));
    expect(rejected.tone).toBe('muted');
    expect(rejected.detail).toContain('原文保持不变');

    const conflicted = summarizeReviewBatch(batch('conflicted'));
    expect(conflicted.tone).toBe('error');
    expect(conflicted.detail).toContain('未应用');

    expect(describeReviewEntry(entry({ op: 'insert', position: { type: 'root' }, node: {} as never }))).toBe('插入新内容');
    expect(
      describeReviewEntry(entry({ op: 'insert', position: { type: 'after', blockId: 'b1' }, node: {} as never })),
    ).toBe('插入内容');
    expect(describeReviewEntry(entry({ op: 'replace', blockId: 'b1', node: {} as never }))).toBe('修改段落');
    expect(describeReviewEntry(entry({ op: 'delete', blockId: 'b1' }))).toBe('删除内容');
    expect(reviewEntryStatusLabel('pending')).toBe('待审核');
    expect(reviewEntryStatusLabel('accepted')).toBe('已接受');
    expect(reviewEntryStatusLabel('rejected')).toBe('已拒绝');
    expect(reviewEntryStatusLabel('conflicted')).toBe('有冲突');
  });

  it('counts only unresolved review batches', () => {
    const reviewState: ReviewState = {
      documentRevision: 0,
      batches: [
        batch('pending'),
        batch('order_dependent'),
        batch('accepted'),
        batch('rejected'),
        batch('conflicted'),
      ],
    };
    expect(countPendingReviewBatches(reviewState)).toBe(2);
    expect(countPendingReviewBatches(null)).toBe(0);
  });
});
