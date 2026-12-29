import type { AgentEvent } from '../types/events';
import { serializeAgentEvent } from './event-serializer';
import { SSE_HEADERS, SSE_HEARTBEAT, isTerminalEvent } from './stream-protocol';

export interface SseResponseOptions {
  signal?: AbortSignal;
  heartbeatMs?: number;
  /**
   * Called when the browser disconnects or cancels the response stream. Wire
   * this to AbortController.abort() so provider calls are cancelled with the
   * HTTP connection.
   */
  onCancel?: (reason: string) => void;
  /** Called when producing the stream fails unexpectedly. */
  onError?: (error: unknown) => void;
  headers?: Record<string, string>;
}

/**
 * Adapts the unified AgentEvent iterable (or an AgentEventQueue) to an SSE
 * Response. The browser never sees pi-agent-core's internal event shapes.
 */
export function createSseResponse(
  events: AsyncIterable<AgentEvent>,
  options: SseResponseOptions = {},
): Response {
  const encoder = new TextEncoder();
  const heartbeatMs = options.heartbeatMs ?? 15_000;
  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let onAbort: (() => void) | undefined;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          closed = true;
        }
      };
      const cleanup = () => {
        if (heartbeat) clearInterval(heartbeat);
        if (onAbort && options.signal) options.signal.removeEventListener('abort', onAbort);
      };
      const close = () => {
        if (closed) return;
        closed = true;
        cleanup();
        try {
          controller.close();
        } catch {
          // already closed by cancellation
        }
      };

      if (options.signal) {
        onAbort = () => {
          options.onCancel?.('request_aborted');
          close();
        };
        if (options.signal.aborted) {
          onAbort();
          return;
        }
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
      heartbeat = setInterval(() => write(SSE_HEARTBEAT), Math.max(1_000, heartbeatMs));

      try {
        for await (const event of events) {
          if (closed) break;
          write(serializeAgentEvent(event));
          if (isTerminalEvent(event)) {
            // The producer may continue cleanup work, but the protocol is
            // complete. Client-side EventSource consumers will stop on close.
            close();
            break;
          }
        }
        close();
      } catch (error) {
        if (!closed) {
          options.onError?.(error);
          try {
            const errorEvent = {
              type: 'agent_error',
              runId: 'stream',
              sequence: 0,
              timestamp: Date.now(),
              payload: {
                code: 'STREAM_FAILED',
                message: '流式响应中断',
              },
            } as AgentEvent;
            write(serializeAgentEvent(errorEvent));
          } finally {
            close();
          }
        }
      }
    },
    cancel(reason) {
      if (closed) return;
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      if (onAbort && options.signal) options.signal.removeEventListener('abort', onAbort);
      options.onCancel?.(typeof reason === 'string' ? reason : 'client_cancelled');
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      ...SSE_HEADERS,
      ...options.headers,
    },
  });
}
