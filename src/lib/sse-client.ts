export interface ClientSseEvent<T = unknown> {
  id?: string;
  event?: string;
  data: T;
  raw: string;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function readApiError(response: Response): Promise<ApiClientError> {
  let code = 'REQUEST_FAILED';
  let message = `请求失败（HTTP ${response.status}）`;
  let details: unknown;
  try {
    const body = (await response.json()) as {
      error?: { code?: string; message?: string; details?: unknown };
    };
    if (body.error?.code) code = body.error.code;
    if (body.error?.message) message = body.error.message;
    details = body.error?.details;
  } catch {
    // use defaults
  }
  return new ApiClientError(response.status, code, message, details);
}

function parseFrame(frame: string): { id?: string; event?: string; data: string } | null {
  const dataLines: string[] = [];
  let id: string | undefined;
  let event: string | undefined;
  for (const line of frame.replace(/\r\n/g, '\n').split('\n')) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon >= 0 ? line.slice(0, colon) : line;
    const value = colon >= 0 ? line.slice(colon + 1).replace(/^ /, '') : '';
    if (field === 'data') dataLines.push(value);
    else if (field === 'event') event = value;
    else if (field === 'id') id = value;
  }
  if (!dataLines.length) return null;
  return {
    ...(id ? { id } : {}),
    ...(event ? { event } : {}),
    data: dataLines.join('\n'),
  };
}

/**
 * Browser SSE consumer using fetch + ReadableStream so POST requests and CSRF
 * headers are supported (EventSource only supports GET). Works with Lumiaki's
 * unified AgentEvent SSE protocol as well as OpenAI-compatible frames.
 */
export async function consumeSse<T = unknown>(
  response: Response,
  onEvent: (event: ClientSseEvent<T>) => void | Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (!response.ok) throw await readApiError(response);
  if (!response.body) throw new ApiClientError(response.status, 'NO_STREAM', '服务器未返回流式响应');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let separator = buffer.indexOf('\n\n');
      while (separator >= 0) {
        const frame = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        separator = buffer.indexOf('\n\n');
        const parsed = parseFrame(frame);
        if (!parsed) continue;
        let data: unknown = parsed.data;
        try {
          data = JSON.parse(parsed.data);
        } catch {
          // Plain-text event data (for example [DONE]).
        }
        await onEvent({
          ...(parsed.id ? { id: parsed.id } : {}),
          ...(parsed.event ? { event: parsed.event } : {}),
          data: data as T,
          raw: parsed.data,
        });
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const parsed = parseFrame(buffer);
      if (parsed) {
        let data: unknown = parsed.data;
        try {
          data = JSON.parse(parsed.data);
        } catch {
          // keep text
        }
        await onEvent({
          ...(parsed.id ? { id: parsed.id } : {}),
          ...(parsed.event ? { event: parsed.event } : {}),
          data: data as T,
          raw: parsed.data,
        });
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // releaseLock can throw after cancellation
    }
  }
}

export async function apiJson<T>(
  url: string,
  init: RequestInit & { csrfToken?: string } = {},
): Promise<T> {
  const { csrfToken, headers, ...rest } = init;
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...rest,
    headers: {
      ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
      ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
      ...(headers as Record<string, string> | undefined),
    },
  });
  if (!response.ok) throw await readApiError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
