import { composeEditor } from '@haklex/rich-compose';
import { allEditorModules } from '@haklex/rich-compose/editor';
import { LumiaAudioNode } from '../nodes/lumia-audio';

/**
 * Single memoized Haklex editor composition for Lumiaki. Formatting, node
 * editing, slash menus, table/image/link behavior all come from Haklex's
 * published modules; Lumiaki supplies only app-level plugins and persistence.
 */
export const BlogHaklexEditor = composeEditor({
  modules: [
    ...allEditorModules,
    { name: 'lumia-audio', nodes: [LumiaAudioNode] },
  ],
});
