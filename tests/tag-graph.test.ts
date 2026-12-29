import { describe, expect, it } from 'vitest';

import {
  TAG_GRAPH_HEIGHT,
  TAG_GRAPH_WIDTH,
  buildTagGraph,
  type TagGraphPostTagPair,
  type TagGraphTag,
} from '@/lib/tags/graph';

const TAGS: TagGraphTag[] = [
  { id: 't-astro', slug: 'astro', name: 'Astro', postCount: 3 },
  { id: 't-ai', slug: 'ai', name: 'AI', postCount: 2 },
  { id: 't-design', slug: 'design', name: '设计', postCount: 1 },
  { id: 't-life', slug: 'life', name: '生活', postCount: 1 },
];

const PAIRS: TagGraphPostTagPair[] = [
  { postId: 'post-1', tagId: 't-astro' },
  { postId: 'post-1', tagId: 't-ai' },
  { postId: 'post-1', tagId: 't-astro' },
  { postId: 'post-2', tagId: 't-astro' },
  { postId: 'post-2', tagId: 't-ai' },
  { postId: 'post-3', tagId: 't-astro' },
  { postId: 'post-3', tagId: 't-design' },
  { postId: 'post-4', tagId: 't-life' },
];

describe('buildTagGraph', () => {
  it('returns an empty graph when there are no tags', () => {
    expect(buildTagGraph([], PAIRS)).toEqual({ nodes: [], edges: [], truncated: false });
  });

  it('centers a single node and emits no edges', () => {
    const graph = buildTagGraph([TAGS[0]!], []);
    expect(graph.nodes).toHaveLength(1);
    expect(graph.nodes[0]).toMatchObject({ slug: 'astro', x: 50, y: 50, degree: 0, order: 0 });
    expect(graph.edges).toEqual([]);
    expect(graph.truncated).toBe(false);
  });

  it('weights edges by shared published posts and dedupes repeated pair rows', () => {
    const graph = buildTagGraph(TAGS, PAIRS);

    expect(graph.nodes.map((node) => node.slug)).toEqual(['astro', 'ai', 'life', 'design']);
    expect(graph.nodes.map((node) => node.postCount)).toEqual([3, 2, 1, 1]);

    expect(graph.edges.map((edge) => [edge.source, edge.target, edge.weight])).toEqual([
      ['ai', 'astro', 2],
      ['astro', 'design', 1],
    ]);
    expect(graph.edges[0]?.weightRatio).toBe(1);
    expect(graph.edges[1]?.weightRatio).toBe(0.5);

    const degrees = Object.fromEntries(graph.nodes.map((node) => [node.slug, node.degree]));
    expect(degrees).toEqual({ astro: 2, ai: 1, design: 1, life: 0 });
  });

  it('places every node inside the canvas with finite, normalized coordinates', () => {
    const graph = buildTagGraph(TAGS, PAIRS);
    const slugs = new Set(graph.nodes.map((node) => node.slug));
    const maxPostCount = Math.max(...TAGS.map((tag) => tag.postCount));

    for (const node of graph.nodes) {
      expect(Number.isFinite(node.x)).toBe(true);
      expect(Number.isFinite(node.y)).toBe(true);
      expect(node.x).toBeGreaterThan(0);
      expect(node.x).toBeLessThan(100);
      expect(node.y).toBeGreaterThan(0);
      expect(node.y).toBeLessThan(100);
      expect(node.diameter).toBeGreaterThanOrEqual(11);
      expect(node.diameter).toBeLessThanOrEqual(24);
      expect(node.size).toBeCloseTo(Math.sqrt(node.postCount / maxPostCount), 2);
    }

    for (const edge of graph.edges) {
      expect(slugs.has(edge.source)).toBe(true);
      expect(slugs.has(edge.target)).toBe(true);
      expect(edge.source).not.toBe(edge.target);
      expect(edge.path.startsWith('M ')).toBe(true);
      expect(edge.path).toContain(' Q ');
    }
  });

  it('is deterministic and independent of input ordering', () => {
    const forward = buildTagGraph(TAGS, PAIRS);
    const reversed = buildTagGraph([...TAGS].reverse(), [...PAIRS].reverse());
    expect(reversed).toEqual(forward);
    expect(buildTagGraph(TAGS, PAIRS)).toEqual(forward);
  });

  it('keeps the focused tag when clamping to maxNodes and marks the graph truncated', () => {
    const graph = buildTagGraph(TAGS, PAIRS, { maxNodes: 2, focusSlug: 'life' });
    expect(graph.nodes).toHaveLength(2);
    expect(graph.nodes.map((node) => node.slug)).toEqual(['astro', 'life']);
    expect(graph.edges).toEqual([]);
    expect(graph.truncated).toBe(true);

    const included = buildTagGraph(TAGS, PAIRS, { maxNodes: 2, focusSlug: 'astro' });
    expect(included.nodes.map((node) => node.slug)).toEqual(['astro', 'ai']);
    expect(included.truncated).toBe(true);
  });

  it('truncates edges by weight and ignores pairs referencing unknown tags', () => {
    const tags: TagGraphTag[] = [
      { id: 'a', slug: 'alpha', name: 'Alpha', postCount: 4 },
      { id: 'b', slug: 'beta', name: 'Beta', postCount: 3 },
      { id: 'c', slug: 'gamma', name: 'Gamma', postCount: 2 },
      { id: 'd', slug: 'delta', name: 'Delta', postCount: 1 },
    ];
    const pairs: TagGraphPostTagPair[] = [
      { postId: '1', tagId: 'a' },
      { postId: '1', tagId: 'b' },
      { postId: '2', tagId: 'a' },
      { postId: '2', tagId: 'b' },
      { postId: '3', tagId: 'b' },
      { postId: '3', tagId: 'c' },
      { postId: '4', tagId: 'a' },
      { postId: '4', tagId: 'c' },
      { postId: '5', tagId: 'a' },
      { postId: '5', tagId: 'c' },
      { postId: '6', tagId: 'a' },
      { postId: '6', tagId: 'unknown' },
    ];

    const graph = buildTagGraph(tags, pairs, { maxEdges: 2 });
    expect(graph.edges.map((edge) => [edge.source, edge.target, edge.weight])).toEqual([
      ['alpha', 'beta', 2],
      ['alpha', 'gamma', 2],
    ]);
    expect(graph.nodes).toHaveLength(4);
    expect(graph.truncated).toBe(false);
  });

  it('keeps edge geometry within the configured logical canvas', () => {
    const graph = buildTagGraph(TAGS, PAIRS);
    for (const edge of graph.edges) {
      const numbers = edge.path.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
      expect(numbers).toHaveLength(6);
      const [x1, y1, cx, cy, x2, y2] = numbers;
      for (const value of [x1, y1, cx, cy, x2, y2]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      expect(x1).toBeGreaterThanOrEqual(0);
      expect(x1).toBeLessThanOrEqual(TAG_GRAPH_WIDTH);
      expect(x2).toBeGreaterThanOrEqual(0);
      expect(x2).toBeLessThanOrEqual(TAG_GRAPH_WIDTH);
      expect(y1).toBeGreaterThanOrEqual(0);
      expect(y1).toBeLessThanOrEqual(TAG_GRAPH_HEIGHT);
      expect(y2).toBeGreaterThanOrEqual(0);
      expect(y2).toBeLessThanOrEqual(TAG_GRAPH_HEIGHT);
    }
  });
});
