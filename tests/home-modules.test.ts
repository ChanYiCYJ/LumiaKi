import { describe, expect, it } from 'vitest';

import { pageSchemaDocumentSchema } from '@/ai/generators/schema-generator';
import type { DocumentCodecPort } from '@/ai/types/tool';
import {
  normalizeHomeModuleOrder,
  orderHomeComponents,
  type HomeDefaultLayoutItem,
} from '@/config/home-modules';
import { PageRepository } from '@/server/db/page-repository';
import { PageService } from '@/server/services/page-service';
import { TestD1 } from './helpers/sqlite-d1';

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

const hero = { type: 'hero', heading: 'Hello' } as const;

describe('homepage component order', () => {
  it('falls back to the legacy before/after layout when no per-page order exists', () => {
    const layout: HomeDefaultLayoutItem[] = [
      { id: 'profile', position: 'before' },
      { id: 'featured', position: 'after' },
      { id: 'taxonomy', position: 'before' },
      { id: 'latest', position: 'after' },
    ];
    expect(normalizeHomeModuleOrder(undefined, 3, layout)).toEqual([
      { id: 'profile', afterSection: 0 },
      { id: 'featured', afterSection: 3 },
      { id: 'taxonomy', afterSection: 0 },
      { id: 'latest', afterSection: 3 },
    ]);
    expect(orderHomeComponents(2, normalizeHomeModuleOrder(undefined, 2, layout))).toEqual([
      { kind: 'default', id: 'profile' },
      { kind: 'default', id: 'taxonomy' },
      { kind: 'section', index: 0 },
      { kind: 'section', index: 1 },
      { kind: 'default', id: 'featured' },
      { kind: 'default', id: 'latest' },
    ]);
  });

  it('normalizes unknown, duplicate and out-of-range slots without losing defaults', () => {
    const order = normalizeHomeModuleOrder(
      [
        { id: 'latest', afterSection: 1 },
        { id: 'latest', afterSection: 0 },
        { id: 'unknown', afterSection: 0 },
        { id: 'featured', afterSection: 99 },
        { id: 'profile', afterSection: -3 },
      ],
      2,
    );
    expect(order).toEqual([
      { id: 'latest', afterSection: 1 },
      { id: 'featured', afterSection: 2 },
      { id: 'profile', afterSection: 0 },
      { id: 'taxonomy', afterSection: 2 },
    ]);
  });

  it('interleaves default blocks and schema modules while filtering hidden defaults', () => {
    const order = normalizeHomeModuleOrder(
      [
        { id: 'profile', afterSection: 0 },
        { id: 'featured', afterSection: 1 },
        { id: 'latest', afterSection: 1 },
        { id: 'taxonomy', afterSection: 2 },
      ],
      2,
    );
    expect(orderHomeComponents(2, order, ['profile'])).toEqual([
      { kind: 'section', index: 0 },
      { kind: 'default', id: 'featured' },
      { kind: 'default', id: 'latest' },
      { kind: 'section', index: 1 },
      { kind: 'default', id: 'taxonomy' },
    ]);
  });
});

describe('page schema with homepage defaults', () => {
  it('requires at least one schema section unless a homepage order is present', () => {
    expect(() =>
      pageSchemaDocumentSchema.parse({ version: 1, title: 'Blank', sections: [] }),
    ).toThrow();
    const parsed = pageSchemaDocumentSchema.parse({
      version: 1,
      title: 'Home',
      sections: [],
      homeOrder: [{ id: 'profile', afterSection: 0 }],
    });
    expect(parsed.sections).toEqual([]);
    expect(parsed.homeOrder).toEqual([{ id: 'profile', afterSection: 0 }]);
    expect(() =>
      pageSchemaDocumentSchema.parse({
        version: 1,
        title: 'Home',
        sections: [hero],
        homeOrder: [
          { id: 'profile', afterSection: 0 },
          { id: 'profile', afterSection: 1 },
        ],
      }),
    ).toThrow();
    const withHidden = pageSchemaDocumentSchema.parse({
      version: 1,
      title: 'Home',
      sections: [hero],
      homeHidden: ['latest', 'profile'],
    });
    expect(withHidden.homeHidden).toEqual(['latest', 'profile']);
    expect(() =>
      pageSchemaDocumentSchema.parse({
        version: 1,
        title: 'Home',
        sections: [hero],
        homeHidden: ['profile', 'profile'],
      }),
    ).toThrow();
  });

  it('allows the homepage to keep only default blocks but rejects empty regular pages', async () => {
    const repo = new PageRepository(asD1(new TestD1()));
    const service = new PageService(repo, {} as DocumentCodecPort);
    const home = await repo.createDraft({
      authorId: null,
      title: 'Home',
      slug: 'home-modules',
      schema: { version: 1, title: 'Home', sections: [hero] },
    });
    const saved = await service.savePageDraft({
      id: home.id,
      title: 'Home',
      schema: {
        version: 1,
        title: 'Home',
        sections: [],
        homeOrder: [{ id: 'profile', afterSection: 0 }],
      },
      actorId: '',
    });
    expect(saved.schema.sections).toEqual([]);
    expect(saved.schema.homeOrder).toEqual([{ id: 'profile', afterSection: 0 }]);

    const about = await repo.createDraft({
      authorId: null,
      title: 'About',
      slug: 'about',
      schema: { version: 1, title: 'About', sections: [hero] },
    });
    await expect(
      service.savePageDraft({
        id: about.id,
        title: 'About',
        schema: {
          version: 1,
          title: 'About',
          sections: [],
          homeOrder: [{ id: 'profile', afterSection: 0 }],
        },
        actorId: '',
      }),
    ).rejects.toThrow('页面至少保留一个模块');
  });

  it('accepts an existing empty homepage even when no homeOrder was stored yet', async () => {
    const repo = new PageRepository(asD1(new TestD1()));
    const service = new PageService(repo, {} as DocumentCodecPort);
    const home = await repo.createDraft({
      authorId: null,
      title: 'Home',
      slug: 'home-modules',
      schema: { version: 1, title: 'Home', sections: [hero] },
    });
    const saved = await service.savePageDraft({
      id: home.id,
      title: 'Home',
      schema: { version: 1, title: 'Home', sections: [] },
      actorId: '',
    });
    expect(saved.schema.sections).toEqual([]);
    expect(saved.schema.homeOrder).toBeUndefined();
  });
});
