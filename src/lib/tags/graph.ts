/**
 * Deterministic semantic graph layout for the tags index.
 *
 * Nodes are tags, edges are co-occurrence relationships (two tags attached to
 * the same published post). The force simulation runs on the server once per
 * request and produces fixed percentage positions, so the browser only needs
 * CSS transitions instead of a per-frame animation loop.
 */
export const TAG_GRAPH_WIDTH = 760;
export const TAG_GRAPH_HEIGHT = 420;
export const TAG_GRAPH_MAX_NODES = 64;
export const TAG_GRAPH_MAX_EDGES = 180;

const TAG_GRAPH_PADDING_X = 100;
const TAG_GRAPH_PADDING_Y = 52;

export interface TagGraphTag {
  id: string;
  slug: string;
  name: string;
  postCount: number;
}

export interface TagGraphPostTagPair {
  postId: string;
  tagId: string;
}

export interface TagGraphOptions {
  focusSlug?: string | null;
  maxNodes?: number;
  maxEdges?: number;
}

export interface TagGraphNode {
  id: string;
  slug: string;
  name: string;
  postCount: number;
  degree: number;
  /** Normalised post-count ratio used by the node diameter. */
  size: number;
  diameter: number;
  x: number;
  y: number;
  order: number;
}

export interface TagGraphEdge {
  source: string;
  target: string;
  weight: number;
  weightRatio: number;
  path: string;
  order: number;
}

export interface TagGraph {
  nodes: TagGraphNode[];
  edges: TagGraphEdge[];
  truncated: boolean;
}

interface TagGraphEdgeInput {
  source: string;
  target: string;
  weight: number;
}

interface Position {
  x: number;
  y: number;
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createSeededRandom(seed: number): () => number {
  let state = seed || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function compareTags(a: TagGraphTag, b: TagGraphTag): number {
  return (
    b.postCount - a.postCount ||
    a.name.localeCompare(b.name, 'en') ||
    a.slug.localeCompare(b.slug, 'en')
  );
}

function selectGraphTags(tags: TagGraphTag[], options: TagGraphOptions): TagGraphTag[] {
  const ordered = [...tags].sort(compareTags);
  const maxNodes = Math.max(1, options.maxNodes ?? TAG_GRAPH_MAX_NODES);
  const selected = ordered.slice(0, maxNodes);
  if (options.focusSlug && !selected.some((tag) => tag.slug === options.focusSlug)) {
    const focus = ordered.find((tag) => tag.slug === options.focusSlug);
    if (focus) {
      if (selected.length >= maxNodes) selected.pop();
      selected.push(focus);
    }
  }
  return selected;
}

function buildCooccurrenceEdges(
  tags: TagGraphTag[],
  pairs: TagGraphPostTagPair[],
  maxEdges: number,
): TagGraphEdgeInput[] {
  const allowedIds = new Set(tags.map((tag) => tag.id));
  const idToSlug = new Map(tags.map((tag) => [tag.id, tag.slug]));
  const postTags = new Map<string, Set<string>>();

  for (const pair of pairs) {
    if (!pair.postId || !allowedIds.has(pair.tagId)) continue;
    let set = postTags.get(pair.postId);
    if (!set) {
      set = new Set<string>();
      postTags.set(pair.postId, set);
    }
    set.add(pair.tagId);
  }

  const weights = new Map<string, { a: string; b: string; weight: number }>();
  for (const tagIds of postTags.values()) {
    if (tagIds.size < 2) continue;
    const sorted = [...tagIds].sort();
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        const a = sorted[i]!;
        const b = sorted[j]!;
        const key = `${a}\u0000${b}`;
        const existing = weights.get(key);
        if (existing) existing.weight += 1;
        else weights.set(key, { a, b, weight: 1 });
      }
    }
  }

  const edges: TagGraphEdgeInput[] = [];
  for (const entry of weights.values()) {
    const source = idToSlug.get(entry.a);
    const target = idToSlug.get(entry.b);
    if (!source || !target || source === target) continue;
    edges.push(
      source.localeCompare(target, 'en') <= 0
        ? { source, target, weight: entry.weight }
        : { source: target, target: source, weight: entry.weight },
    );
  }

  edges.sort(
    (a, b) =>
      b.weight - a.weight ||
      a.source.localeCompare(b.source, 'en') ||
      a.target.localeCompare(b.target, 'en'),
  );
  return edges.slice(0, Math.max(0, maxEdges));
}

function layoutPositions(tags: TagGraphTag[], edges: TagGraphEdgeInput[]): Position[] {
  const count = tags.length;
  if (count === 0) return [];

  const width = TAG_GRAPH_WIDTH;
  const height = TAG_GRAPH_HEIGHT;
  const centerX = width / 2;
  const centerY = height / 2;
  if (count === 1) return [{ x: centerX, y: centerY }];

  const padX = Math.min(TAG_GRAPH_PADDING_X, width * 0.2);
  const padY = Math.min(TAG_GRAPH_PADDING_Y, height * 0.18);
  const usableWidth = width - padX * 2;
  const usableHeight = height - padY * 2;
  const random = createSeededRandom(
    hashString(
      tags
        .map((tag) => tag.slug)
        .sort()
        .join('|'),
    ),
  );

  const positions: Position[] = tags.map((_, index) => {
    const angle = (index / count) * Math.PI * 2 + (random() - 0.5) * 0.5;
    const radius = 0.6 + random() * 0.4;
    return {
      x: centerX + Math.cos(angle) * usableWidth * 0.4 * radius,
      y: centerY + Math.sin(angle) * usableHeight * 0.4 * radius,
    };
  });

  const indexBySlug = new Map(tags.map((tag, index) => [tag.slug, index]));
  const links: Array<{ u: number; v: number; weight: number }> = [];
  for (const edge of edges) {
    const u = indexBySlug.get(edge.source);
    const v = indexBySlug.get(edge.target);
    if (u === undefined || v === undefined || u === v) continue;
    links.push({ u, v, weight: Math.max(1, edge.weight) });
  }

  const ideal = Math.sqrt((usableWidth * usableHeight) / count) * 1.12;
  const iterations = count <= 8 ? 260 : count <= 16 ? 220 : count <= 32 ? 175 : count <= 48 ? 135 : 100;
  const maxStep = Math.min(usableWidth, usableHeight) * 0.16;
  const gravity = 0.18;
  const dispX = new Float64Array(count);
  const dispY = new Float64Array(count);

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    dispX.fill(0);
    dispY.fill(0);

    for (let i = 0; i < count; i += 1) {
      const pi = positions[i]!;
      for (let j = i + 1; j < count; j += 1) {
        const pj = positions[j]!;
        let dx = pi.x - pj.x;
        let dy = pi.y - pj.y;
        let distance = Math.hypot(dx, dy);
        if (distance < 0.01) {
          dx = (random() - 0.5) * 0.2;
          dy = (random() - 0.5) * 0.2;
          distance = Math.hypot(dx, dy) || 0.01;
        }
        const force = (ideal * ideal) / distance;
        const ux = dx / distance;
        const uy = dy / distance;
        dispX[i]! += ux * force;
        dispY[i]! += uy * force;
        dispX[j]! -= ux * force;
        dispY[j]! -= uy * force;
      }
    }

    for (const link of links) {
      const a = positions[link.u]!;
      const b = positions[link.v]!;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const distance = Math.hypot(dx, dy) || 0.01;
      const strength = Math.min(1.5, 0.82 + link.weight * 0.18);
      const force = ((distance * distance) / ideal) * strength;
      const ux = dx / distance;
      const uy = dy / distance;
      dispX[link.u]! -= ux * force;
      dispY[link.u]! -= uy * force;
      dispX[link.v]! += ux * force;
      dispY[link.v]! += uy * force;
    }

    const step = maxStep * (1 - iteration / iterations) + 0.5;
    for (let i = 0; i < count; i += 1) {
      const position = positions[i]!;
      dispX[i]! += (centerX - position.x) * gravity;
      dispY[i]! += (centerY - position.y) * gravity;
      const magnitude = Math.hypot(dispX[i]!, dispY[i]!);
      if (magnitude > 0) {
        const move = Math.min(magnitude, step);
        position.x += (dispX[i]! / magnitude) * move;
        position.y += (dispY[i]! / magnitude) * move;
      }
      position.x = Math.min(width - padX, Math.max(padX, position.x));
      position.y = Math.min(height - padY, Math.max(padY, position.y));
    }
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const position of positions) {
    minX = Math.min(minX, position.x);
    maxX = Math.max(maxX, position.x);
    minY = Math.min(minY, position.y);
    maxY = Math.max(maxY, position.y);
  }
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const scale = Math.min(
    spanX > 0.01 ? usableWidth / spanX : Infinity,
    spanY > 0.01 ? usableHeight / spanY : Infinity,
  );
  const safeScale = Number.isFinite(scale) ? scale : 1;

  return positions.map((position) => ({
    x:
      spanX > 0.01
        ? padX + (position.x - minX) * safeScale + (usableWidth - spanX * safeScale) / 2
        : centerX,
    y:
      spanY > 0.01
        ? padY + (position.y - minY) * safeScale + (usableHeight - spanY * safeScale) / 2
        : centerY,
  }));
}

function buildEdgePath(
  a: Position,
  b: Position,
  source: string,
  target: string,
): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distance = Math.hypot(dx, dy) || 1;
  const sign = hashString(`${source}|${target}`) % 2 === 0 ? 1 : -1;
  const bend = Math.min(26, distance * 0.12) * sign;
  const controllerX = (a.x + b.x) / 2 + (-dy / distance) * bend;
  const controllerY = (a.y + b.y) / 2 + (dx / distance) * bend;
  return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${controllerX.toFixed(1)} ${controllerY.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
}

export function buildTagGraph(
  tags: TagGraphTag[],
  pairs: TagGraphPostTagPair[],
  options: TagGraphOptions = {},
): TagGraph {
  if (tags.length === 0) return { nodes: [], edges: [], truncated: false };

  const graphTags = selectGraphTags(tags, options);
  const maxEdges = options.maxEdges ?? TAG_GRAPH_MAX_EDGES;
  const edgeInputs = buildCooccurrenceEdges(graphTags, pairs, maxEdges);
  const positions = layoutPositions(graphTags, edgeInputs);
  const positionBySlug = new Map<string, Position>();
  const positionById = new Map<string, Position>();
  graphTags.forEach((tag, index) => {
    const position = positions[index]!;
    positionBySlug.set(tag.slug, position);
    positionById.set(tag.id, position);
  });

  const degreeBySlug = new Map<string, number>();
  for (const edge of edgeInputs) {
    degreeBySlug.set(edge.source, (degreeBySlug.get(edge.source) ?? 0) + 1);
    degreeBySlug.set(edge.target, (degreeBySlug.get(edge.target) ?? 0) + 1);
  }

  const maxPostCount = Math.max(...graphTags.map((tag) => tag.postCount), 1);
  const nodes: TagGraphNode[] = graphTags.map((tag, index) => {
    const position = positionById.get(tag.id) ?? positions[index]!;
    const size = Math.sqrt(Math.max(1, tag.postCount) / maxPostCount);
    return {
      id: tag.id,
      slug: tag.slug,
      name: tag.name,
      postCount: tag.postCount,
      degree: degreeBySlug.get(tag.slug) ?? 0,
      size: Math.round(size * 1000) / 1000,
      diameter: Math.round((11 + 13 * size) * 10) / 10,
      x: Math.round((position.x / TAG_GRAPH_WIDTH) * 10000) / 100,
      y: Math.round((position.y / TAG_GRAPH_HEIGHT) * 10000) / 100,
      order: index,
    };
  });

  const maxEdgeWeight = Math.max(...edgeInputs.map((edge) => edge.weight), 1);
  const edges: TagGraphEdge[] = edgeInputs.flatMap((edge, index) => {
    const a = positionBySlug.get(edge.source);
    const b = positionBySlug.get(edge.target);
    if (!a || !b) return [];
    return [
      {
        source: edge.source,
        target: edge.target,
        weight: edge.weight,
        weightRatio: Math.round((edge.weight / maxEdgeWeight) * 1000) / 1000,
        path: buildEdgePath(a, b, edge.source, edge.target),
        order: index,
      },
    ];
  });

  return {
    nodes,
    edges,
    truncated: graphTags.length < tags.length,
  };
}
