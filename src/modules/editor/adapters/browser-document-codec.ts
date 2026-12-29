import {
  createDefaultRegistry,
  deserializeFromXml,
  serializeToXml,
} from '@haklex/rich-litexml';

import { registerLumiaLitexml } from './lumia-litexml';

const registry = createDefaultRegistry();
registerLumiaLitexml(registry);

/** Browser-only LiteXML ↔ Lexical conversion for Studio content modules. */
export function litexmlToLexicalBrowser(litexml: string): unknown {
  return deserializeFromXml(litexml, registry);
}

export function lexicalToLitexmlBrowser(lexicalState: unknown): string {
  return serializeToXml(lexicalState as never, registry);
}
