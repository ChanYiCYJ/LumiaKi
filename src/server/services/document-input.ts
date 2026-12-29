import type { DocumentCodecPort, LexicalDocument } from '@/ai/types/tool';
import { BadRequestError } from '../http/errors';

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
