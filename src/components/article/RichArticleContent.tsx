import {
  dedupNodes,
  mergeModules,
  RichRenderer,
  wrapLazy,
  type BuiltinNodeRenderer,
  type ImageClickPayload,
  type RichRendererModule,
} from '@haklex/rich-compose';
import { alertModule } from '@haklex/rich-compose/modules/alert';
import { bannerModule } from '@haklex/rich-compose/modules/banner';
import { chartModule } from '@haklex/rich-compose/modules/chart';
import { chatModule } from '@haklex/rich-compose/modules/chat';
import { codeBlockModule } from '@haklex/rich-compose/modules/code-block';
import { codeSnippetModule } from '@haklex/rich-compose/modules/code-snippet';
import { embedModule } from '@haklex/rich-compose/modules/embed';
import { fileModule } from '@haklex/rich-compose/modules/file';
import { galleryModule } from '@haklex/rich-compose/modules/gallery';
import { imageModule } from '@haklex/rich-compose/modules/image';
import { katexModule } from '@haklex/rich-compose/modules/katex';
import { linkCardModule } from '@haklex/rich-compose/modules/link-card';
import { mentionModule } from '@haklex/rich-compose/modules/mention';
import { mermaidModule } from '@haklex/rich-compose/modules/mermaid';
import { nestedDocModule } from '@haklex/rich-compose/modules/nested-doc';
import { pollModule } from '@haklex/rich-compose/modules/poll';
import { rubyModule } from '@haklex/rich-compose/modules/ruby';
import { stepsModule } from '@haklex/rich-compose/modules/steps';
import { videoModule } from '@haklex/rich-compose/modules/video';
import {
  NestedContentRendererProvider,
  semanticClassNames,
  sharedStyles,
} from '@haklex/rich-editor/static';
import { CodeBlockRenderer } from '@haklex/rich-renderer-codeblock/static';
import { MermaidRenderer } from '@haklex/rich-renderer-mermaid/static';
import type { SerializedEditorState } from 'lexical';
import { type ComponentType, type ReactNode, useCallback } from 'react';

import { BlogWhiteboardNode } from './WhiteboardAdapter';
import { LumiaAudioNode } from '@/modules/editor/nodes/lumia-audio';
import { useDocumentTheme } from '@/lib/use-document-theme';

type ColorScheme = 'light' | 'dark';
type Variant = 'article' | 'note' | 'comment' | 'chat';

function openImage(payload: ImageClickPayload) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<ImageClickPayload>('lumia:image-open', { detail: payload }));
}

/**
 * Haklex's own module composition, with two deliberate host choices:
 * - CodeBlock + Mermaid use their synchronous static renderers so both are
 *   present in the server-rendered HTML instead of Suspense skeletons.
 * - `lang` is forwarded to RichRenderer so Chinese punctuation typography
 *   applies. `composeRenderer` in 0.76.1 does not forward that prop.
 */
function configureModules(): RichRendererModule[] {
  const baseModules: RichRendererModule[] = [
    alertModule,
    bannerModule,
    chartModule,
    chatModule,
    codeBlockModule,
    codeSnippetModule,
    embedModule,
    fileModule,
    galleryModule,
    imageModule,
    katexModule,
    linkCardModule,
    mentionModule,
    mermaidModule,
    nestedDocModule,
    pollModule,
    rubyModule,
    stepsModule,
    videoModule,
    { name: 'lumia-whiteboard', nodes: [BlogWhiteboardNode] },
    { name: 'lumia-audio', nodes: [LumiaAudioNode] },
  ];
  return baseModules.map((module) => {
    if (module === imageModule) return imageModule.setup({ onImageClick: openImage });
    if (module === galleryModule) return galleryModule.setup({ onImageClick: openImage });
    return module;
  });
}

function composeProviders(
  modules: RichRendererModule[],
): ComponentType<{ children: ReactNode }> {
  const providers = modules
    .map((module) => module.Provider)
    .filter((provider): provider is ComponentType<{ children: ReactNode }> => Boolean(provider));

  if (providers.length === 0) {
    return function Providers({ children }) {
      return <>{children}</>;
    };
  }

  return function Providers({ children }) {
    let content: ReactNode = children;
    for (let index = providers.length - 1; index >= 0; index -= 1) {
      const Provider = providers[index]!;
      content = <Provider>{content}</Provider>;
    }
    return <>{content}</>;
  };
}

const modules = mergeModules(undefined, configureModules());
const extraNodes = dedupNodes(modules.flatMap((module) => module.nodes ?? []));
const Providers = composeProviders(modules);
const rendererConfig = (() => {
  const config: Record<string, ComponentType<any>> = {};
  for (const module of modules) {
    if (module.renderers) Object.assign(config, module.renderers);
  }
  Object.assign(config, wrapLazy(modules));
  config.CodeBlock = CodeBlockRenderer;
  config.Mermaid = MermaidRenderer;
  return config;
})();

/**
 * Haklex's builtin table decorator emits `<table><tr>` without a `<tbody>`.
 * Browsers insert one during parsing, which makes the first client render
 * differ from SSR. This small override keeps the same Haklex classes while
 * emitting a valid table body, avoiding a full hydration mismatch.
 */
const builtinNodeOverrides: Record<string, BuiltinNodeRenderer> = {
  table: (_node, key, children) => (
    <div
      className={`${semanticClassNames.tableScrollableWrapper} ${sharedStyles.tableScrollableWrapper}`}
      key={key}
    >
      <table className={`${semanticClassNames.table} ${sharedStyles.table}`}>
        <tbody>{children}</tbody>
      </table>
    </div>
  ),
};

interface ArticleContentProps {
  value: SerializedEditorState;
  theme?: ColorScheme;
  lang?: string;
  variant?: Variant;
  nested?: boolean;
  className?: string;
  /**
   * Public rich-content surfaces follow the document theme after hydration
   * while still receiving the request's saved theme for the first paint.
   */
  followDocumentTheme?: boolean;
}

export function RichArticleContent({
  value,
  theme = 'light',
  lang = 'zh-CN',
  variant = 'article',
  nested = false,
  className,
  followDocumentTheme = false,
}: ArticleContentProps) {
  const activeTheme = useDocumentTheme(theme, followDocumentTheme);
  const renderNested = useCallback(
    (nextValue: SerializedEditorState, overrideVariant?: Variant) => (
      <RichArticleContent
        lang={lang}
        nested
        theme={activeTheme}
        value={nextValue}
        variant={overrideVariant ?? variant}
      />
    ),
    [activeTheme, lang, variant],
  );

  return (
    <NestedContentRendererProvider value={renderNested}>
      <Providers>
        <RichRenderer
          builtinNodeOverrides={builtinNodeOverrides}
          className={className}
          extraNodes={extraNodes}
          lang={lang}
          nested={nested}
          rendererConfig={rendererConfig as any}
          theme={activeTheme}
          value={value}
          variant={variant}
        />
      </Providers>
    </NestedContentRendererProvider>
  );
}
