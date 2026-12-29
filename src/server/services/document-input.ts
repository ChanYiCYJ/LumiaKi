import type { DocumentCodecPort, LexicalDocument } from '@/ai/types/tool';
import { BadRequestError } from '../http/errors';
import {
  dedupeWarnings,
  markdownToLexicalState,
  normalizeObsidianMarkdown,
  stripLeadingHeading,
  type ImportWarning,
} from './markdown-import';

export const EMPTY_LITEXML = '<doc><p></p></doc>';

/**
 * Single place where API/editor input becomes the canonical three-format
 * document. Lexical JSON wins when both representations are supplied.
 */
export async function documentFromInput(
  codec: DocumentCodecPort,
  input: { lexicalState?: unknown; litexml?: string },
  options: { allowEmpty?: boolean } = {},
): Promise<LexicalDocument> {
  try {
    if (input.lexicalState !== undefined && input.lexicalState !== null) {
      const state = input.lexicalState;
      if (!state || typeof state !== 'object' || !('root' in (state as Record<string, unknown>))) {
        throw new BadRequestError('lexicalState 必须是带 root 的 Lexical SerializedEditorState');
      }
      const litexml = await codec.lexicalToLitexml(state);
      const markdown = await codec.lexicalToMarkdown(state);
      return { lexicalState: state, litexml, markdown };
    }
    if (input.litexml) {
      await codec.validateLitexml(input.litexml);
      const lexicalState = await codec.litexmlToLexical(input.litexml);
      const litexml = await codec.lexicalToLitexml(lexicalState);
      const markdown = await codec.lexicalToMarkdown(lexicalState);
      return { lexicalState, litexml, markdown };
    }
    if (options.allowEmpty) {
      const lexicalState = await codec.litexmlToLexical(EMPTY_LITEXML);
      return {
        lexicalState,
        litexml: EMPTY_LITEXML,
        markdown: await codec.lexicalToMarkdown(lexicalState),
      };
    }
    throw new BadRequestError('必须提供 lexicalState 或 litexml');
  } catch (error) {
    if (error instanceof BadRequestError) throw error;
    throw new BadRequestError(
      `文档校验失败: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export async function documentFromMarkdown(
  codec: DocumentCodecPort,
  markdown: string,
  options: { title?: string; assets?: Record<string, string> } = {},
): Promise<{ document: LexicalDocument; warnings: ImportWarning[] }> {
  const body = options.title ? stripLeadingHeading(markdown, options.title) : markdown;
  const normalized = normalizeObsidianMarkdown(body, options.assets ?? {});
  let lexicalState: unknown;
  try {
    lexicalState = await markdownToLexicalState(normalized.markdown);
  } catch (error) {
    if (error instanceof BadRequestError) throw error;
    throw new BadRequestError(
      `Markdown 转换失败: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const document = await documentFromInput(codec, { lexicalState });
  return { document, warnings: dedupeWarnings(normalized.warnings) };
}

/**
 * 统一处理 Agent API 的 markdown / litexml / lexicalState 三种正文输入。
 * 同时提供多种格式会产生歧义，因此直接拒绝而不是静默选一个。
 */
export async function documentFromAgentInput(
  codec: DocumentCodecPort,
  input: { markdown?: string; litexml?: string; lexicalState?: unknown },
  options: { allowEmpty?: boolean; title?: string } = {},
): Promise<{ document: LexicalDocument; warnings: ImportWarning[] }> {
  const provided = [
    input.markdown !== undefined,
    input.litexml !== undefined,
    input.lexicalState !== undefined,
  ].filter(Boolean).length;
  if (provided > 1) {
    throw new BadRequestError('markdown、litexml、lexicalState 只能提供一种');
  }
  if (input.markdown !== undefined) {
    return documentFromMarkdown(codec, input.markdown, options.title ? { title: options.title } : {});
  }
  const document = await documentFromInput(
    codec,
    {
      ...(input.lexicalState !== undefined ? { lexicalState: input.lexicalState } : {}),
      ...(input.litexml !== undefined ? { litexml: input.litexml } : {}),
    },
    { allowEmpty: options.allowEmpty ?? false },
  );
  return { document, warnings: [] };
}
