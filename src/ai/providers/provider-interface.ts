import type {
  ChatCompletionMessage,
  GatewayStreamEvent,
  ModelToolDefinition,
} from '../types/provider';

export class AiCoreError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryable: boolean;
  readonly details?: unknown;

  constructor(
    code: string,
    message: string,
    options: { status?: number; retryable?: boolean; details?: unknown; cause?: unknown } = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AiCoreError';
    this.code = code;
    this.status = options.status ?? 500;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
  }
}

export class AiAbortError extends Error {
  readonly code = 'ABORTED';
  readonly status = 499;
  constructor(message = '任务已取消') {
    super(message);
    this.name = 'AiAbortError';
  }
}

export class ProviderHttpError extends AiCoreError {
  constructor(status: number, body: string) {
    super(
      status === 429 ? 'PROVIDER_RATE_LIMITED' : 'PROVIDER_ERROR',
      `模型服务返回 ${status}${body ? `: ${body.slice(0, 600)}` : ''}`,
      { status: status === 429 ? 429 : 502, retryable: status === 429 || status >= 500 },
    );
    this.name = 'ProviderHttpError';
  }
}

export interface ClientStreamRequest {
  apiKey: string;
  baseUrl: string;
  model: string;
  messages: ChatCompletionMessage[];
  tools?: ModelToolDefinition[];
  temperature: number;
  maxOutputTokens: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface ModelClient {
  stream(request: ClientStreamRequest): AsyncIterable<GatewayStreamEvent>;
}

export type ModelClientFactory = () => ModelClient;
