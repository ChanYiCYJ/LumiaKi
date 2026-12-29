import { composeEditor } from '@haklex/rich-compose';
import { allEditorModules } from '@haklex/rich-compose/editor';

/**
 * Single memoized Haklex editor composition for Lumia Blog. Formatting, node
 * editing, slash menus, table/image/link behavior all come from Haklex's
 * published modules; Lumia supplies only app-level plugins and persistence.
 */
export const BlogHaklexEditor = composeEditor({
  modules: [...allEditorModules],
});
