import type { RunPersistencePort } from '../types/agent';

export interface RunAbortHandle {
  runId: string;
  controller: AbortController;
  signal: AbortSignal;
  abort(reason?: string): void;
  dispose(): void;
}

/**
 * In-isolate run registry. The abort API can immediately cancel a run that is
 * executing in the same isolate. Across isolates the runtime also polls the
 * durable abort flag in D1 (AbortPoller).
 */
export class RunAbortRegistry {
  private readonly runs = new Map<string, RunAbortHandle>();

  register(runId: string, externalSignal?: AbortSignal): RunAbortHandle {
    const controller = new AbortController();
    let unsubscribeExternal: (() => void) | undefined;
    if (externalSignal) {
      const onAbort = () => {
        if (!controller.signal.aborted) controller.abort(externalSignal.reason ?? 'request_aborted');
      };
      if (externalSignal.aborted) onAbort();
      else {
        externalSignal.addEventListener('abort', onAbort, { once: true });
        unsubscribeExternal = () => externalSignal.removeEventListener('abort', onAbort);
      }
    }

    const handle: RunAbortHandle = {
      runId,
      controller,
      signal: controller.signal,
      abort: (reason?: string) => {
        if (!controller.signal.aborted) controller.abort(reason ?? 'user_aborted');
      },
      dispose: () => {
        unsubscribeExternal?.();
        this.runs.delete(runId);
      },
    };
    this.runs.set(runId, handle);
    return handle;
  }

  abort(runId: string, reason = 'user_aborted'): boolean {
    const handle = this.runs.get(runId);
    if (!handle) return false;
    handle.abort(reason);
    return true;
  }

  has(runId: string): boolean {
    return this.runs.has(runId);
  }

  get size(): number {
    return this.runs.size;
  }

  clear(): void {
    for (const handle of this.runs.values()) handle.dispose();
    this.runs.clear();
  }
}

/**
 * Polls D1's `abort_requested` flag. This is intentionally low frequency so a
 * streaming run stays cheap while an abort from another Worker isolate still
 * reaches the active run within about one second.
 */
export function startAbortPoller(input: {
  runId: string;
  port: Pick<RunPersistencePort, 'isAbortRequested'> | undefined;
  onAbort: (reason: string) => void;
  intervalMs?: number;
}): () => void {
  if (!input.port) return () => {};
  const intervalMs = Math.max(250, input.intervalMs ?? 1_000);
  let stopped = false;
  let inFlight = false;
  const tick = async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      const requested = await input.port!.isAbortRequested(input.runId);
      if (requested && !stopped) {
        stopped = true;
        input.onAbort('abort_requested_in_database');
      }
    } catch {
      // Abort polling is best-effort; the user-facing abort API still records
      // the request, and the run has its own budget/timeout bounds.
    } finally {
      inFlight = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  void tick();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

export function combineAbortSignals(signals: Array<AbortSignal | undefined>): AbortSignal {
  const controller = new AbortController();
  for (const signal of signals) {
    if (!signal) continue;
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new DOMException('Task was aborted', 'AbortError');
  }
}
