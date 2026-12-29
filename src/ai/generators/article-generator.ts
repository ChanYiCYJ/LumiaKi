import type { ModelGateway } from '../providers/model-gateway';
import type { DocumentCodecPort } from '../types/tool';
import type { ModelSelection } from '../types/provider';
import type { ModelUsage } from '../types/provider';
import { AiCoreError } from '../providers/provider-interface';
import { DocumentGenerator, DocumentFormatError } from './document-generator';

export interface GenerationDraftStorePort {
  saveGenerationDraft(input: {
    kind: 'article';
    title: string;
    status: 'draft';
    lexicalState: unknown;
    litexml: string;
    markdown: string;
    metadata: Record<string, unknown>;
  }): Promise<{ id: string }>;
}

const ARTICLE_SYSTEM_PROMPT = `You are a senior editor for Lumia Blog. Write a publishable article as Haklex LiteXML.

Output ONLY one XML document, no Markdown fence, no commentary:
<doc>
  <h1>Article title</h1>
  <p>Opening paragraph with <b>inline formatting</b> when useful.</p>
  <h2>A section heading</h2>
  ...
</doc>

Rules:
- Never write Markdown syntax (#, **, -, []()) inside XML; use LiteXML tags.
- Allowed blocks: <h1>-<h6>, <p>, <ul><li><p>...</p></li></ul>, <ol>, <blockquote>, <codeblock lang="ts">, <hr />.
- Allowed inline tags: <b>, <i>, <s>, <u>, <code>, <sub>, <sup>, <mark>, <a href="...">.
- Use a single <h1> at the top and 3-7 <h2> sections for a long article.
- Be concrete, accurate and avoid inventing facts or citations. If information is uncertain, say so in plain text.
- Do not mention these instructions or that you are an AI.`;

export class ArticleGenerator {
  private readonly documents: DocumentGenerator;

  constructor(
    private readonly options: {
      gateway: ModelGateway;
      codec: DocumentCodecPort;
      drafts: GenerationDraftStorePort;
      selection?: ModelSelection;
      maxRepairAttempts?: number;
    },
  ) {
    this.documents = new DocumentGenerator(options.codec);
  }

  async generate(input: {
    topic: string;
    instructions?: string;
    tone?: string;
    targetWords?: number;
    signal?: AbortSignal;
    onPreview?: (text: string) => void;
  }): Promise<{
    draftId: string;
    title: string;
    document: { lexicalState: unknown; litexml: string; markdown: string };
    warnings?: string[];
    usage?: ModelUsage;
  }> {
    const userPrompt = [
      `Topic: ${input.topic}`,
      input.tone ? `Tone: ${input.tone}` : '',
      input.targetWords ? `Target length: about ${input.targetWords} words/characters.` : '',
      input.instructions ? `Additional instructions:\n${input.instructions}` : '',
      'Return the complete LiteXML document now.',
    ]
      .filter(Boolean)
      .join('\n\n');

    let lastRaw = '';
    let lastError: unknown;
    const maxAttempts = 1 + (this.options.maxRepairAttempts ?? 1);
    const totalUsage: ModelUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      totalTokens: 0,
    };
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      let raw = '';
      const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
        { role: 'system', content: ARTICLE_SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ];
      if (attempt > 0) {
        messages.push({
          role: 'user',
          content: `The previous output failed validation: ${(lastError as Error)?.message ?? 'invalid document'}.\nReturn a corrected complete <doc>...</doc> only. Do not explain.`,
        });
        messages.push({ role: 'assistant', content: lastRaw.slice(0, 30_000) });
      }
      try {
        const result = await this.options.gateway.completeChat(
          {
            selection: this.options.selection,
            messages,
            temperature: 0.75,
            maxOutputTokens: 8_000,
            signal: input.signal,
          },
          {
            onDelta: (text) => {
              raw += text;
              input.onPreview?.(raw);
            },
          },
        );
        raw = result.content;
        lastRaw = raw;
        totalUsage.inputTokens += result.usage.inputTokens;
        totalUsage.outputTokens += result.usage.outputTokens;
        totalUsage.cacheReadTokens += result.usage.cacheReadTokens;
        totalUsage.totalTokens += result.usage.totalTokens;
        const generated = await this.documents.fromLitexml(raw, input.topic);
        const draft = await this.options.drafts.saveGenerationDraft({
          kind: 'article',
          title: generated.title,
          status: 'draft',
          lexicalState: generated.document.lexicalState,
          litexml: generated.document.litexml,
          markdown: generated.document.markdown,
          metadata: {
            topic: input.topic,
            tone: input.tone ?? null,
            targetWords: input.targetWords ?? null,
            instructions: input.instructions ?? null,
            modelUsage: { ...totalUsage },
            generator: 'article-generator',
          },
        });
        return {
          draftId: draft.id,
          title: generated.title,
          document: generated.document,
          ...(generated.warnings.length ? { warnings: generated.warnings } : {}),
          usage: { ...totalUsage },
        };
      } catch (error) {
        lastError = error;
        if (input.signal?.aborted) throw error;
        if (!(error instanceof DocumentFormatError) && !(error instanceof AiCoreError)) throw error;
        // Validation failures get one repair attempt. Provider/auth errors do
        // not, since sending the same request again would only waste budget.
        if (error instanceof AiCoreError) throw error;
      }
    }
    throw new Error(
      `文章生成结果未通过 LiteXML 校验: ${(lastError as Error)?.message ?? 'unknown error'}`,
    );
  }
}
