/**
 * Fixed homepage blocks rendered by the home template (not page schema
 * modules). Studio can hide them; the public home page skips hidden ones.
 */
export const HOME_MODULES_SLUG = 'home-modules';

export const HOME_DEFAULT_MODULE_IDS = ['profile', 'featured', 'latest', 'taxonomy'] as const;

export type HomeDefaultModuleId = (typeof HOME_DEFAULT_MODULE_IDS)[number];
export type HomeDefaultModulePosition = 'before' | 'after';

export interface HomeDefaultLayoutItem {
  id: HomeDefaultModuleId;
  position: HomeDefaultModulePosition;
}

/**
 * Per-page placement for the fixed homepage blocks. `afterSection` is the
 * number of schema sections rendered before the block, so 0 places it above
 * every module and `sections.length` places it below every module. Storing the
 * slot in the home page schema lets default blocks interleave with regular
 * modules per language instead of being limited to before/after groups.
 */
export interface HomeModuleOrderItem {
  id: HomeDefaultModuleId;
  afterSection: number;
}

export type HomeComponentEntry =
  | { kind: 'default'; id: HomeDefaultModuleId }
  | { kind: 'section'; index: number };

export const HOME_DEFAULT_MODULES: ReadonlyArray<{
  id: HomeDefaultModuleId;
  label: string;
  /** `before` renders above schema modules, `after` below them. */
  position: 'before' | 'after';
}> = [
  { id: 'profile', label: '个人简介', position: 'before' },
  { id: 'featured', label: '精选文章', position: 'after' },
  { id: 'latest', label: '最新文章', position: 'after' },
  { id: 'taxonomy', label: '分类与标签', position: 'after' },
];

export function isHomeDefaultModuleId(value: unknown): value is HomeDefaultModuleId {
  return (
    typeof value === 'string' &&
    (HOME_DEFAULT_MODULE_IDS as readonly string[]).includes(value)
  );
}

export function defaultHomeModuleLayout(): HomeDefaultLayoutItem[] {
  return HOME_DEFAULT_MODULES.map((item) => ({ id: item.id, position: item.position }));
}

/**
 * Studio persists the order and before/after slot of the fixed homepage
 * blocks. Unknown, duplicate or malformed entries are dropped, and missing
 * blocks are appended with their built-in slot so a partial payload can never
 * make a default block disappear.
 */
export function normalizeHomeModuleLayout(value: unknown): HomeDefaultLayoutItem[] {
  const defaults = defaultHomeModuleLayout();
  if (!Array.isArray(value)) return defaults;
  const seen = new Set<HomeDefaultModuleId>();
  const layout: HomeDefaultLayoutItem[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const candidate = item as { id?: unknown; position?: unknown };
    if (!isHomeDefaultModuleId(candidate.id) || seen.has(candidate.id)) continue;
    const position: HomeDefaultModulePosition =
      candidate.position === 'before' || candidate.position === 'after'
        ? candidate.position
        : HOME_DEFAULT_MODULES.find((entry) => entry.id === candidate.id)?.position ?? 'after';
    seen.add(candidate.id);
    layout.push({ id: candidate.id, position });
  }
  for (const fallback of defaults) {
    if (!seen.has(fallback.id)) layout.push(fallback);
  }
  return layout;
}

function clampHomeSectionSlot(value: unknown, sectionCount: number): number {
  const count = Math.max(0, Math.trunc(sectionCount));
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(Math.max(Math.trunc(value), 0), count);
}

/** Converts the legacy "before/after all modules" layout into slot placements. */
export function homeModuleOrderFromLayout(
  layout: unknown,
  sectionCount: number,
): HomeModuleOrderItem[] {
  const count = Math.max(0, Math.trunc(sectionCount));
  return normalizeHomeModuleLayout(layout).map((item) => ({
    id: item.id,
    afterSection: item.position === 'before' ? 0 : count,
  }));
}

/**
 * Normalizes the per-page default-block order. Unknown or duplicate ids are
 * dropped, slots are clamped to the current section count, and missing default
 * blocks fall back to the legacy layout so a partial payload never loses one.
 */
export function normalizeHomeModuleOrder(
  value: unknown,
  sectionCount: number,
  fallbackLayout?: unknown,
): HomeModuleOrderItem[] {
  const count = Math.max(0, Math.trunc(sectionCount));
  const fallback = homeModuleOrderFromLayout(fallbackLayout, count);
  if (!Array.isArray(value)) return fallback;
  const seen = new Set<HomeDefaultModuleId>();
  const order: HomeModuleOrderItem[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const candidate = item as { id?: unknown; afterSection?: unknown };
    if (!isHomeDefaultModuleId(candidate.id) || seen.has(candidate.id)) continue;
    const fallbackSlot =
      fallback.find((entry) => entry.id === candidate.id)?.afterSection ?? 0;
    const hasSlot =
      typeof candidate.afterSection === 'number' && Number.isFinite(candidate.afterSection);
    seen.add(candidate.id);
    order.push({
      id: candidate.id,
      afterSection: hasSlot
        ? clampHomeSectionSlot(candidate.afterSection, count)
        : fallbackSlot,
    });
  }
  for (const entry of fallback) {
    if (!seen.has(entry.id)) order.push(entry);
  }
  return order;
}

/**
 * Flattens page sections and visible default blocks into one ordered list.
 * Default blocks sharing a slot keep their stored order before the section at
 * that index.
 */
export function orderHomeComponents(
  sectionCount: number,
  order: readonly HomeModuleOrderItem[],
  hiddenIds: readonly HomeDefaultModuleId[] = [],
): HomeComponentEntry[] {
  const count = Math.max(0, Math.trunc(sectionCount));
  const hidden = new Set(hiddenIds);
  const bySlot = new Map<number, HomeDefaultModuleId[]>();
  for (const item of order) {
    if (hidden.has(item.id)) continue;
    const slot = clampHomeSectionSlot(item.afterSection, count);
    const list = bySlot.get(slot) ?? [];
    list.push(item.id);
    bySlot.set(slot, list);
  }
  const entries: HomeComponentEntry[] = [];
  for (let slot = 0; slot <= count; slot += 1) {
    for (const id of bySlot.get(slot) ?? []) entries.push({ kind: 'default', id });
    if (slot < count) entries.push({ kind: 'section', index: slot });
  }
  return entries;
}

/** Drops unknown/duplicate ids so stored settings can never hide other blocks. */
export function normalizeHiddenHomeModules(value: unknown): HomeDefaultModuleId[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<HomeDefaultModuleId>();
  for (const item of value) {
    if (isHomeDefaultModuleId(item)) seen.add(item);
  }
  return HOME_DEFAULT_MODULE_IDS.filter((id) => seen.has(id));
}
