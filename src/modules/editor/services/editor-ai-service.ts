export type EditorModelRef = {
  providerId: string;
  modelId: string;
};

export function encodeEditorModelRef(ref: EditorModelRef): string {
  return `${ref.providerId}::${ref.modelId}`;
}

export function decodeEditorModelRef(value: string): EditorModelRef | { providerId?: undefined; modelId: string } {
  const index = value.indexOf('::');
  if (index > 0) {
    return {
      providerId: value.slice(0, index),
      modelId: value.slice(index + 2),
    };
  }
  return { modelId: value };
}

export type EditorAiOperation = 'rewrite' | 'continue' | 'summarize' | 'expand';

export interface EditorAiSuggestionRequest {
  operation: EditorAiOperation;
  instruction?: string;
  tone?: string;
  selection?: {
    text: string;
    anchorBlockId?: string;
    focusBlockId?: string;
    anchorOffset?: number;
    focusOffset?: number;
  };
  /** Canonical LiteXML for the blocks relevant to the request. */
  litexml: string;
  providerId?: string;
  modelId?: string;
}

export interface EditorAiSuggestion {
  operation: EditorAiOperation;
  /** Replacement LiteXML document (validated by the server). */
  litexml: string;
  blockId?: string;
  warnings: string[];
}

export class EditorAiServiceError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'EditorAiServiceError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function parseError(response: Response): Promise<never> {
  let message = `请求失败（HTTP ${response.status}）`;
  let code = 'REQUEST_FAILED';
  let details: unknown;
  try {
    const body = (await response.json()) as {
      error?: { code?: string; message?: string; details?: unknown };
    };
    if (body.error?.message) message = body.error.message;
    if (body.error?.code) code = body.error.code;
    details = body.error?.details;
  } catch {
    // keep generic message
  }
  throw new EditorAiServiceError(response.status, code, message, details);
}

/**
 * Calls the server-side structured edit endpoints. The assistant's response is
 * always a LiteXML document; the caller stages it in Haklex Diff Review and
 * must not mutate the live editor document directly.
 */
export async function requestEditorAiSuggestion(
  input: EditorAiSuggestionRequest,
  csrfToken: string,
): Promise<EditorAiSuggestion> {
  const response = await fetch(`/api/editor/ai/${input.operation}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) await parseError(response);
  return (await response.json()) as EditorAiSuggestion;
}

export { decodeEditorModelRef as parseEditorModelRef };
