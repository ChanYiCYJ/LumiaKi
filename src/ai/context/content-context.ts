import type { ContentServicePort, PageServicePort } from '../types/tool';

const MAX_LITEXML_CHARS = 36_000;
const MAX_MARKDOWN_CHARS = 18_000;

function clamp(value: string | null | undefined, limit: number): string {
  if (!value) return '';
  return value.length <= limit ? value : `${value.slice(0, limit)}\n…[truncated ${value.length - limit} chars]`;
}

export class ContentContext {
  constructor(
    private readonly content: Pick<ContentServicePort, 'getPost'>,
    private readonly pages?: Pick<PageServicePort, 'getPage'>,
  ) {}

  async forPost(postId: string): Promise<string> {
    const post = await this.content.getPost(postId);
    if (!post) return '';
    const lines = [
      `<current_post id="${post.id}" status="${post.status}" version="${post.version}">`,
      `<title>${post.title.replace(/[<>]/g, '')}</title>`,
      post.litexml ? `<litexml>\n${clamp(post.litexml, MAX_LITEXML_CHARS)}\n</litexml>` : '',
      post.markdown
        ? `<markdown>\n${clamp(post.markdown, MAX_MARKDOWN_CHARS)}\n</markdown>`
        : '',
      '</current_post>',
    ];
    return lines.filter(Boolean).join('\n');
  }

  async forPage(pageId: string): Promise<string> {
    if (!this.pages) return '';
    const page = await this.pages.getPage(pageId);
    if (!page) return '';
    return [
      `<current_page id="${page.id}" status="${page.status}" version="${page.version}">`,
      `<title>${page.title.replace(/[<>]/g, '')}</title>`,
      `<schema>\n${clamp(JSON.stringify(page.schema, null, 2), MAX_LITEXML_CHARS)}\n</schema>`,
      '</current_page>',
    ].join('\n');
  }
}
