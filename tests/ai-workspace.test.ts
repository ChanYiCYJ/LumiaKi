import { describe, expect, it } from 'vitest';
import { TestD1 } from './helpers/sqlite-d1';
import { UserRepository } from '@/server/db/user-repository';
import { ConversationRepository } from '@/server/db/conversation-repository';
import { ApprovalRepository } from '@/server/db/approval-repository';
import { parseMarkdown, parseMarkdownInline, safeMarkdownUrl } from '@/lib/markdown';

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

async function makeUsers(d1: D1Database) {
  const users = new UserRepository(d1);
  const first = await users.create({
    email: 'owner@example.com',
    name: 'Owner',
    role: 'admin',
    passwordHash: 'hash',
    passwordSalt: 'salt',
    passwordIterations: 1,
  });
  const second = await users.create({
    email: 'other@example.com',
    name: 'Other',
    role: 'editor',
    passwordHash: 'hash',
    passwordSalt: 'salt',
    passwordIterations: 1,
  });
  return { first, second };
}

describe('conversation workspace repository', () => {
  it('lists/searches/renames/deletes only the owner conversation and keeps attachments', async () => {
    const db = new TestD1();
    const d1 = asD1(db);
    const { first, second } = await makeUsers(d1);
    const repo = new ConversationRepository(d1);

    const firstConversation = await repo.create({ userId: first.id, title: '100% Agent 工作台' });
    const secondConversation = await repo.create({ userId: first.id, title: '其他对话' });
    const otherConversation = await repo.create({ userId: second.id, title: '别人的对话' });

    expect((await repo.listByUser(first.id)).map((item) => item.id)).toEqual([
      secondConversation.id,
      firstConversation.id,
    ]);
    expect((await repo.listByUser(first.id, 50, '100%')).map((item) => item.id)).toEqual([
      firstConversation.id,
    ]);
    expect((await repo.listByUser(first.id, 50, '_')).map((item) => item.id)).toEqual([]);
    expect((await repo.listByUser(second.id)).map((item) => item.id)).toEqual([otherConversation.id]);

    const studioConversation = await repo.create({
      userId: first.id,
      title: 'Studio current page',
      scopePageId: 'page-1',
    });
    expect(studioConversation.scopePageId).toBe('page-1');
    expect((await repo.getById(studioConversation.id))?.scopePageId).toBe('page-1');
    expect((await repo.listByUser(first.id)).map((item) => item.id)).not.toContain(
      studioConversation.id,
    );
    expect(
      (await repo.listByUser(first.id, 50, undefined, 'page-1')).map((item) => item.id),
    ).toEqual([studioConversation.id]);
    expect(
      await repo.listByUser(second.id, 50, undefined, 'page-1'),
    ).toEqual([]);

    await repo.addMessage({
      conversationId: firstConversation.id,
      role: 'user',
      content: '请查看附件',
      attachments: [
        {
          id: 'media-1',
          filename: 'cover.png',
          mimeType: 'image/png',
          size: 1234,
          url: '/api/media/media-1/content',
          altText: '封面',
        },
      ],
    });
    const messages = await repo.listMessages({ conversationId: firstConversation.id, limit: 20 });
    expect(messages).toHaveLength(1);
    expect(messages[0]?.attachments[0]).toMatchObject({
      id: 'media-1',
      filename: 'cover.png',
      altText: '封面',
    });

    expect(await repo.rename({ id: firstConversation.id, userId: second.id, title: '越权改名' })).toBeNull();
    const renamed = await repo.rename({
      id: firstConversation.id,
      userId: first.id,
      title: '重构后的标题',
    });
    expect(renamed?.title).toBe('重构后的标题');
    expect((await repo.getById(firstConversation.id))?.title).toBe('重构后的标题');

    const approvals = new ApprovalRepository(d1);
    const approval = await approvals.create({
      runId: 'run-1',
      conversationId: firstConversation.id,
      toolCallId: 'call-1',
      toolName: 'publish_post',
      args: { postId: 'post-1' },
      argsHash: 'hash',
      requestedBy: first.id,
      reason: '需要确认',
    });

    expect(await repo.delete({ id: firstConversation.id, userId: second.id })).toBe(false);
    expect(await repo.delete({ id: firstConversation.id, userId: first.id })).toBe(true);
    expect(await repo.getById(firstConversation.id)).toBeNull();
    expect(await repo.listMessages({ conversationId: firstConversation.id, limit: 20 })).toEqual([]);
    expect((await repo.getById(secondConversation.id))?.id).toBe(secondConversation.id);

    await approvals.expireForConversation({
      conversationId: firstConversation.id,
      requestedBy: first.id,
    });
    expect((await approvals.findById(approval.id))?.status).toBe('expired');
  });
});

describe('assistant Markdown parser', () => {
  it('parses headings, lists, code fences, tables and quotes without HTML injection', () => {
    const blocks = parseMarkdown(
      [
        '# 标题',
        '',
        '- 第一项',
        '- 第二项',
        '',
        '```ts',
        'const value = 1;',
        '```',
        '',
        '| 名称 | 值 |',
        '| --- | --- |',
        '| A | <script>alert(1)</script> |',
        '',
        '> 引用内容',
      ].join('\n'),
    );
    expect(blocks.map((block) => block.type)).toEqual([
      'heading',
      'list',
      'code',
      'table',
      'quote',
    ]);
    const code = blocks.find((block) => block.type === 'code');
    expect(code).toMatchObject({ language: 'ts', value: 'const value = 1;' });
    const table = blocks.find((block) => block.type === 'table');
    expect(table?.type === 'table' ? table.rows[0]?.[1] : '').toBe('<script>alert(1)</script>');
  });

  it('parses inline markup and rejects unsafe URLs', () => {
    const inline = parseMarkdownInline(
      '**粗体**、`code`、[站点](https://example.com)、![图片](/api/media/one/content)、[坏链接](javascript:alert(1))',
    );
    expect(inline.some((node) => node.type === 'strong')).toBe(true);
    expect(inline.some((node) => node.type === 'code')).toBe(true);
    expect(inline.some((node) => node.type === 'link')).toBe(true);
    expect(inline.some((node) => node.type === 'image')).toBe(true);
    expect(inline.some((node) => node.type === 'text' && node.value.includes('javascript:'))).toBe(
      true,
    );
    expect(safeMarkdownUrl('javascript:alert(1)')).toBeNull();
    expect(safeMarkdownUrl('data:image/png;base64,AA', 'image')).toBeNull();
    expect(safeMarkdownUrl('//evil.example/path')).toBeNull();
    expect(safeMarkdownUrl('/api/media/one/content', 'image')).toBe('/api/media/one/content');
  });
});
