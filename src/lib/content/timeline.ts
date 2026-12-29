import { DEFAULT_LOCALE, type Locale } from '@/i18n/config';
import { archiveParts } from '@/lib/format';
import type { PostSummary } from './types';

export interface TimelineMonth {
  key: string;
  id: string;
  year: string;
  month: string;
  label: string;
  posts: PostSummary[];
}

export interface TimelineYear {
  id: string;
  year: string;
  postCount: number;
  months: TimelineMonth[];
}

/**
 * Groups posts in the order they are given so newest-first and oldest-first
 * timelines keep the same month / year ordering as the query.
 */
export function groupPostsByTimeline(posts: PostSummary[], locale: Locale = DEFAULT_LOCALE): TimelineYear[] {
  const years: TimelineYear[] = [];
  const yearMap = new Map<string, TimelineYear>();
  const monthMap = new Map<string, TimelineMonth>();

  for (const post of posts) {
    const { year, month, monthLabel } = archiveParts(post.publishedAt, locale);
    let yearGroup = yearMap.get(year);
    if (!yearGroup) {
      yearGroup = { id: `year-${year}`, year, postCount: 0, months: [] };
      yearMap.set(year, yearGroup);
      years.push(yearGroup);
    }

    const monthKey = `${year}-${month}`;
    let monthGroup = monthMap.get(monthKey);
    if (!monthGroup) {
      monthGroup = {
        key: monthKey,
        id: `month-${monthKey}`,
        year,
        month,
        label: monthLabel,
        posts: [],
      };
      monthMap.set(monthKey, monthGroup);
      yearGroup.months.push(monthGroup);
    }

    monthGroup.posts.push(post);
    yearGroup.postCount += 1;
  }

  return years;
}
