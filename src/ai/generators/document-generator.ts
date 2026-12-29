import type { DocumentCodecPort, LexicalDocument } from '../types/tool';

export class DocumentFormatError extends Error {
  readonly code = 'DOCUMENT_FORMAT_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'DocumentFormatError';
  }
}

/**
 * Model output is untrusted text. This adapter accepts only Haklex LiteXML,
 * normalizes it through the codec and rejects empty/invalid documents.
 */
export function extractLiteXmlDocument(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) throw new DocumentFormatError('模型返回了空文档');
  const fenced =
    trimmed.match(/```(?:xml|html)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? trimmed;
  const start = fenced.search(/<doc(?:\s[^>]*)?>/i);
  if (start >= 0) {
    const end = fenced.toLowerCase().lastIndexOf('</doc>');
    if (end > start) return fenced.slice(start, end + 6).trim();
  }
  // Accept block fragments, but only if they look like LiteXML block tags.
  if (/^\s*<(?:p|h[1-6]|ul|ol|blockquote|codeblock|img|pre|table|mermaid|katex|video)\b/i.test(fenced)) {
    return `<doc>\n${fenced}\n</doc>`;
  }
  throw new DocumentFormatError('模型输出中没有找到 <doc>...</doc> LiteXML 文档');
}

export function extractTitleFromLiteXml(litexml: string, fallback: string): string {
  const match = litexml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (!match) return fallback;
  const title = match[1]!
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return title || fallback;
}

export class DocumentGenerator {
  constructor(private readonly codec: DocumentCodecPort) {}

  async fromLitexml(litexml: string, fallbackTitle = 'Untitled draft'): Promise<{
    title: string;
    document: LexicalDocument;
    warnings: string[];
  }> {
    const xml = extractLiteXmlDocument(litexml);
    const warnings: string[] = [];
    await this.codec.validateLitexml(xml);
    const lexicalState = await this.codec.litexmlToLexical(xml);
    const normalizedLitexml = await this.codec.lexicalToLitexml(lexicalState);
    const markdown = await this.codec.lexicalToMarkdown(lexicalState);
    if (!markdown.trim()) warnings.push('Generated document has no readable text.');
    const title = extractTitleFromLiteXml(normalizedLitexml, fallbackTitle);
    return {
      title,
      document: {
        lexicalState,
        litexml: normalizedLitexml,
        markdown,
      },
      warnings,
    };
  }
}
