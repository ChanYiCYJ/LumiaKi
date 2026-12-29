/**
 * Fixed homepage blocks rendered by the home template (not page schema
 * modules). Studio can hide them; the public home page skips hidden ones.
 */
export const HOME_DEFAULT_MODULE_IDS = ['profile', 'featured', 'latest', 'taxonomy'] as const;

export type HomeDefaultModuleId = (typeof HOME_DEFAULT_MODULE_IDS)[number];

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

/** Drops unknown/duplicate ids so stored settings can never hide other blocks. */
export function normalizeHiddenHomeModules(value: unknown): HomeDefaultModuleId[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<HomeDefaultModuleId>();
  for (const item of value) {
    if (isHomeDefaultModuleId(item)) seen.add(item);
  }
  return HOME_DEFAULT_MODULE_IDS.filter((id) => seen.has(id));
}
