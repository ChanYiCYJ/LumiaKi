import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const skill = readFileSync(
  new URL('../src/skills/lumiaki/SKILL.md', import.meta.url),
  'utf8',
);

describe('Lumiaki Skill translation guidance', () => {
  it('documents how agents attach existing independent translations', () => {
    expect(skill).toContain('POST /api/agent/posts/:id/translation-attach');
    expect(skill).toContain('POST /api/agent/pages/:id/translation-attach');
    expect(skill).toContain('TRANSLATION_ATTACH_TARGET_LINKED');
    expect(skill).toContain('TRANSLATION_ATTACH_LOCALE_OCCUPIED');
    expect(skill).toContain('independent');
    expect(skill).toContain('Do not detach or delete existing translations');
  });

  it('keeps explicit-request and draft/publish boundaries next to attach steps', () => {
    expect(skill).toContain('### Attach an existing independent translation');
    expect(skill).toContain('Publishing either document still requires separate explicit confirmation');
    expect(skill).toContain('Only when the user explicitly asks');
  });

  it('documents changing a publication time with permission and visibility warnings', () => {
    expect(skill).toContain('publishedAt');
    expect(skill).toContain('posts:publish');
    expect(skill).toContain('published time');
    expect(skill).toContain('future');
    expect(skill).toContain('POST_PUBLISHED_AT_REQUIRED');
    expect(skill).toContain('does not create a new content revision');
  });

  it('documents the Agent hot-update protocol and versioned download contract', () => {
    expect(skill).toContain('## 0.1 Skill Hot Update (mandatory)');
    expect(skill).toContain('GET $LUMIAKI_BASE_URL/api/agent/skill');
    expect(skill).toContain('If-None-Match');
    expect(skill).toContain('X-Lumiaki-Skill-Version');
    expect(skill).toContain('no-cache, must-revalidate');
    expect(skill).toContain('Same-origin safety');
    expect(skill).toContain('every 5 minutes');
  });
});
