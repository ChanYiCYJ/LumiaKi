import type {
  CapturedSelection,
  ReviewBatch,
  ReviewEntry,
  ReviewState,
} from '@haklex/rich-agent-core';
import type { SerializedEditorState } from 'lexical';
import { extractPlainText, summarize } from '@/lib/content/lexical';
import type { EditorMetadataForm } from '../types';

export interface ArticleAiContext {
  title: string;
  slug: string;
  status: 'draft' | 'published';
  version: number;
  hasUnpublishedChanges: boolean;
  dirty: boolean;
  category: string;
  tags: string[];
  excerpt: string;
  bodyText: string;
  hasBody: boolean;
  charCount: number;
  blockCount: number;
  selection: CapturedSelection | null;
}

export interface BuildArticleAiContextInput {
  title: string;
  slug: string;
  status: 'draft' | 'published';
  version: number;
  hasUnpublishedChanges: boolean;
  dirty: boolean;
  metadata: Pick<EditorMetadataForm, 'category' | 'tagsText' | 'excerpt'>;
  lexicalState: SerializedEditorState;
  selection?: CapturedSelection | null;
}

export interface ArticleStarterPrompt {
  id: string;
  label: string;
  prompt: string;
  requiresSelection?: boolean;
}

export interface ReviewBatchSummary {
  pending: boolean;
  tone: 'pending' | 'success' | 'muted' | 'error';
  heading: string;
  title: string;
  detail: string;
  entryCount: number;
  pendingCount: number;
}

export function splitArticleTags(tagsText: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of tagsText.split(/[,，\n]/)) {
    const tag = raw.trim();
    const key = tag.toLocaleLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= 20) break;
  }
  return tags;
}

export function buildArticleAiContext(input: BuildArticleAiContextInput): ArticleAiContext {
  const bodyText = extractPlainText(input.lexicalState);
  const rootChildren = (
    input.lexicalState as unknown as { root?: { children?: unknown } }
  ).root?.children;
  return {
    title: input.title.trim() || '未命名文章',
    slug: input.slug.trim(),
    status: input.status,
    version: input.version,
    hasUnpublishedChanges: input.hasUnpublishedChanges,
    dirty: input.dirty,
    category: input.metadata.category.trim(),
    tags: splitArticleTags(input.metadata.tagsText),
    excerpt: input.metadata.excerpt.trim(),
    bodyText,
    hasBody: bodyText.length > 0,
    charCount: bodyText.length,
    blockCount: Array.isArray(rootChildren) ? rootChildren.length : 0,
    selection: input.selection ?? null,
  };
}

export function formatArticleStatusLabel(
  context: Pick<ArticleAiContext, 'status' | 'hasUnpublishedChanges'>,
): string {
  if (context.status === 'published') {
    return context.hasUnpublishedChanges ? '已发布（有未发布修改）' : '已发布';
  }
  return '草稿';
}

export function describeSelection(selection: CapturedSelection | null | undefined): string | null {
  if (!selection) return null;
  if (selection.type === 'text') {
    const preview = summarize(selection.text, 48);
    return preview ? `选中文本「${preview}」` : '选中文本';
  }
  const count = selection.blockIds.length;
  return count === 1 ? '选中 1 个内容块' : `选中 ${count} 个内容块`;
}

export function buildArticleSystemPrompt(context: ArticleAiContext): string {
  const selection = describeSelection(context.selection);
  const excerpt = context.excerpt ? summarize(context.excerpt, 160) : '';
  return [
    '你是 Pilot，Lumiaki 的文章编辑助手，只围绕当前打开的文章工作。',
    '',
    '## 当前文章状态',
    `- 标题：${context.title}`,
    `- 状态：${formatArticleStatusLabel(context)}；当前版本 v${context.version}；${
      context.dirty ? '有未保存更改' : '正文已保存'
    }`,
    `- Slug：${context.slug || '未设置'}`,
    `- 分类：${context.category || '未设置'}`,
    `- 标签：${context.tags.length > 0 ? context.tags.join('、') : '未设置'}`,
    `- 摘要：${excerpt || '未设置'}`,
    `- 正文：${
      context.hasBody
        ? `约 ${context.charCount} 字，${context.blockCount} 个内容块`
        : '当前为空，尚无正文'
    }`,
    `- 当前选区：${selection ?? '无（编辑区未选中文本或内容块）'}`,
    '',
    '## 工作边界',
    '- 只处理当前文章的内容创作、修改、润色、结构优化、续写和标题/摘要建议；不要执行发布、删除、站点设置、媒体库或插件管理等后台操作。',
    '- 标题、Slug、分类、标签、摘要和发布状态由编辑器界面单独管理。不要把这些字段写进正文，也不要通过文档工具修改它们。用户要求优化标题时，只在回复中给出建议标题，不调用正文编辑工具。',
    '- 正文修改必须调用文档工具（insert_node / replace_node / delete_node），并保持未涉及的内容、结构、行内格式和链接不变。',
    '- 文档工具只会把修改暂存到 Diff Review，不会直接写入正式文档。不要在回复中声称修改已应用、已保存或已发布；应说明修改已暂存，等待用户在编辑器中接受或拒绝。',
    '- 用户接受正文修改后，编辑器会自动保存为新版本但不会发布；用户拒绝时原文保持不变。',
    '- 如果存在文本选区，针对选区的请求应使用 replace_node 修改包含该选区的块，并保留选区之外的原有内容。',
    '- 如果文章当前为空，请根据当前标题、分类、标签和摘要起草正文。若用户只要求大纲或标题建议，直接在回复中给出，不要调用文档编辑工具。',
    '- 回复使用简洁、自然的中文，聚焦当前文章，不复述本系统说明。',
  ].join('\n');
}

const TITLE_STARTER: ArticleStarterPrompt = {
  id: 'title-directions',
  label: '推荐标题方向',
  prompt:
    '请根据当前文章标题和已有信息，推荐 5 个更清晰、更有吸引力的标题方向；只在回复中给出建议，不要修改正文。',
};

const SELECTION_STARTERS: ArticleStarterPrompt[] = [
  {
    id: 'polish-selection',
    label: '润色选中文字',
    prompt:
      '请润色我选中的内容：提升清晰度、流畅度和准确性，保持原意、事实、行内格式和链接不变。使用文档工具暂存修改，等待我审核。',
    requiresSelection: true,
  },
  {
    id: 'expand-selection',
    label: '扩写选中内容',
    prompt:
      '请扩写我选中的内容，补充必要的细节或例子，保持原有观点、语气、行内格式和链接。使用文档工具暂存修改，等待我审核。',
    requiresSelection: true,
  },
  {
    id: 'shorten-selection',
    label: '精简选中文字',
    prompt:
      '请精简我选中的内容，删除冗余表达并让重点更突出，保持原意、事实、行内格式和链接。使用文档工具暂存修改，等待我审核。',
    requiresSelection: true,
  },
  TITLE_STARTER,
];

const EMPTY_STARTERS: ArticleStarterPrompt[] = [
  {
    id: 'draft-body',
    label: '写一版初稿',
    prompt:
      '请根据当前文章标题、分类、标签和摘要，为这篇空文章起草一版结构完整的正文初稿。使用文档工具把内容暂存到 Diff Review，等待我审核。',
  },
  {
    id: 'outline',
    label: '先列文章大纲',
    prompt: '请先根据当前文章标题给出清晰的文章大纲和每部分要点，只回复大纲，不要修改正文。',
  },
  {
    id: 'opening',
    label: '写一个开头',
    prompt:
      '请根据当前文章标题写一个吸引读者继续阅读的开头，使用文档工具暂存到正文开头，等待我审核。',
  },
  TITLE_STARTER,
];

const BODY_STARTERS: ArticleStarterPrompt[] = [
  {
    id: 'continue',
    label: '续写下一段',
    prompt:
      '请顺着当前文章的结尾续写下一段，保持现有语气、主题和结构。使用文档工具把新增段落暂存到文末，等待我审核。',
  },
  {
    id: 'improve-opening',
    label: '优化文章开头',
    prompt:
      '请优化当前文章的开头，让引入更清晰、更吸引人，保持原有事实和整体风格。使用文档工具暂存修改，等待我审核。',
  },
  {
    id: 'tighten',
    label: '精简全文冗余',
    prompt:
      '请通读当前文章，找出并精简冗余、重复或啰嗦的表达，保留关键信息和原有结构。对需要修改的段落逐个使用文档工具暂存，等待我审核。',
  },
  TITLE_STARTER,
];

export function buildArticleStarterPrompts(input: {
  hasBody: boolean;
  selection?: CapturedSelection | null;
}): ArticleStarterPrompt[] {
  if (input.selection) return SELECTION_STARTERS;
  if (!input.hasBody) return EMPTY_STARTERS;
  return BODY_STARTERS;
}

export function countPendingReviewBatches(reviewState: ReviewState | null | undefined): number {
  if (!reviewState) return 0;
  return reviewState.batches.filter(
    (batch) => batch.status === 'pending' || batch.status === 'order_dependent',
  ).length;
}

export function summarizeReviewBatch(batch: ReviewBatch): ReviewBatchSummary {
  const entryCount = batch.entries.length;
  const pendingCount = batch.entries.filter((entry) => entry.status === 'pending').length;
  if (batch.status === 'pending' || batch.status === 'order_dependent') {
    return {
      pending: true,
      tone: 'pending',
      heading: batch.status === 'order_dependent' ? '待审核 · 按顺序处理' : '待审核修改',
      title: `${entryCount} 处正文修改等待审核`,
      detail: '修改尚未写入正文。接受后会保存为新版本但不会发布；拒绝则保留原文。',
      entryCount,
      pendingCount,
    };
  }
  if (batch.status === 'accepted') {
    return {
      pending: false,
      tone: 'success',
      heading: '已接受修改',
      title: `已接受 ${entryCount} 处正文修改`,
      detail: '修改已写入正文并自动保存为新版本，不会自动发布。',
      entryCount,
      pendingCount,
    };
  }
  if (batch.status === 'rejected') {
    return {
      pending: false,
      tone: 'muted',
      heading: '已拒绝修改',
      title: `已拒绝 ${entryCount} 处正文修改`,
      detail: '原文保持不变，没有保存新版本。',
      entryCount,
      pendingCount,
    };
  }
  return {
    pending: false,
    tone: 'error',
    heading: '修改有冲突',
    title: `${entryCount} 处修改无法自动应用`,
    detail: '正文已发生变化，这次修改未应用。',
    entryCount,
    pendingCount,
  };
}

export function describeReviewEntry(entry: ReviewEntry): string {
  if (entry.op.op === 'insert') {
    return entry.op.position.type === 'root' ? '插入新内容' : '插入内容';
  }
  if (entry.op.op === 'replace') return '修改段落';
  return '删除内容';
}

export function reviewEntryStatusLabel(status: ReviewEntry['status']): string {
  switch (status) {
    case 'accepted':
      return '已接受';
    case 'rejected':
      return '已拒绝';
    case 'conflicted':
      return '有冲突';
    default:
      return '待审核';
  }
}
