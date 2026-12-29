import { describe, expect, it } from 'vitest';

import { groupPostsByTimeline } from '@/lib/content/timeline';
import type { PostSummary } from '@/lib/content/types';

function makePost(id: string, publishedAt: string): PostSummary {
  return {
    id,
    slug: id,
    title: id,
    summary: '',
    coverImage: null,
    coverAlt: null,
    authorName: 'Lumia',
    featured: false,
    readingMinutes: 1,
    publishedAt,
    updatedAt: publishedAt,
    category: null,
    tags: [],
  };
}

describe('groupPostsByTimeline', () => {
  it('groups posts across months and years in the given order', () => {
    const groups = groupPostsByTimeline([
      makePost('dec-late', '2026-12-29T08:00:00.000Z'),
      makePost('dec-early', '2026-12-01T08:00:00.000Z'),
      makePost('nov', '2026-11-15T08:00:00.000Z'),
      makePost('old-dec', '2025-12-31T08:00:00.000Z'),
      makePost('old-jan', '2025-01-02T08:00:00.000Z'),
    ]);

    expect(groups.map((group) => [group.id, group.postCount])).toEqual([
      ['year-2026', 3],
      ['year-2025', 2],
    ]);
    expect(groups[0]?.months.map((month) => [month.id, month.label, month.posts.map((post) => post.id)])).toEqual([
      ['month-2026-12', '十二月', ['dec-late', 'dec-early']],
      ['month-2026-11', '十一月', ['nov']],
    ]);
    expect(groups[1]?.months.map((month) => month.id)).toEqual(['month-2025-12', 'month-2025-01']);
  });

  it('keeps ascending order for oldest-first timelines', () => {
    const groups = groupPostsByTimeline([
      makePost('old-jan', '2025-01-02T08:00:00.000Z'),
      makePost('old-dec', '2025-12-31T08:00:00.000Z'),
      makePost('new', '2026-12-29T08:00:00.000Z'),
    ]);

    expect(groups.map((group) => group.year)).toEqual(['2025', '2026']);
    expect(groups[0]?.months.map((month) => month.month)).toEqual(['01', '12']);
  });
});
