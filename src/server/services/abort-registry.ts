import { RunAbortRegistry } from '@/ai/runtime/agent-abort';

/**
 * In-isolate abort registry shared by /api/ai/chat and /api/ai/abort. Cross-
 * isolate cancellation is additionally handled by the durable D1 abort flag
 * that the runtime polls while a run is active.
 */
export const globalAgentAbortRegistry = new RunAbortRegistry();
