import type {
  AgentEvent,
  AgentEventInput,
  AgentEventType,
} from '../types/events';

export type AgentEventSink = (event: AgentEvent) => void | Promise<void>;

/**
 * Sequence-aware event bus. Internal pi-agent-core events are translated into
 * the stable protocol in `types/events.ts` before leaving the runtime.
 */
export class AgentEventEmitter {
  readonly runId: string;
  private sequence = 0;
  private readonly sinks = new Set<AgentEventSink>();
  private readonly onSinkError?: (error: unknown, event: AgentEvent) => void;

  constructor(runId: string, options: { onSinkError?: (error: unknown, event: AgentEvent) => void } = {}) {
    this.runId = runId;
    this.onSinkError = options.onSinkError;
  }

  subscribe(sink: AgentEventSink): () => void {
    this.sinks.add(sink);
    return () => this.sinks.delete(sink);
  }

  async emit(input: AgentEventInput): Promise<AgentEvent> {
    const event = {
      ...input,
      runId: this.runId,
      sequence: ++this.sequence,
      timestamp: Date.now(),
    } as AgentEvent;
    for (const sink of this.sinks) {
      try {
        await sink(event);
      } catch (error) {
        this.onSinkError?.(error, event);
      }
    }
    return event;
  }

  get lastSequence(): number {
    return this.sequence;
  }
}

/**
 * Async queue used to bridge push-style runtime events into an SSE
 * ReadableStream. It intentionally has no timers or buffering beyond the
 * consumer's demand: events are queued only when the consumer is slower.
 */
export class AgentEventQueue implements AsyncIterable<AgentEvent> {
  private readonly buffer: AgentEvent[] = [];
  private readonly waiters: Array<(result: IteratorResult<AgentEvent>) => void> = [];
  private closed = false;
  private failure: unknown;

  push(event: AgentEvent): void {
    if (this.closed) return;
    const waiter = this.waiters.shift();
    if (waiter) waiter({ value: event, done: false });
    else this.buffer.push(event);
  }

  fail(error: unknown): void {
    if (this.closed) return;
    this.failure = error;
    this.closed = true;
    for (const waiter of this.waiters.splice(0)) {
      waiter({ value: undefined as unknown as AgentEvent, done: true });
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const waiter of this.waiters.splice(0)) {
      waiter({ value: undefined as unknown as AgentEvent, done: true });
    }
  }

  get failureError(): unknown {
    return this.failure;
  }

  [Symbol.asyncIterator](): AsyncIterator<AgentEvent> {
    return {
      next: () => {
        if (this.buffer.length > 0) {
          return Promise.resolve({ value: this.buffer.shift()!, done: false });
        }
        if (this.closed) {
          if (this.failure) return Promise.reject(this.failure);
          return Promise.resolve({ value: undefined as unknown as AgentEvent, done: true });
        }
        return new Promise<IteratorResult<AgentEvent>>((resolve) => {
          this.waiters.push(resolve);
        });
      },
      return: () => {
        this.close();
        return Promise.resolve({ value: undefined as unknown as AgentEvent, done: true });
      },
    };
  }
}

export function isAgentEventType(value: string): value is AgentEventType {
  return (
    value === 'agent_start' ||
    value === 'assistant_delta' ||
    value === 'assistant_message' ||
    value === 'tool_start' ||
    value === 'tool_progress' ||
    value === 'tool_result' ||
    value === 'usage_update' ||
    value === 'approval_required' ||
    value === 'generation_preview' ||
    value === 'agent_complete' ||
    value === 'agent_error' ||
    value === 'agent_aborted'
  );
}
