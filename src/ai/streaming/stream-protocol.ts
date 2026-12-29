import type { AgentEvent, AgentEventType } from '../types/events';

export const SSE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  'Connection': 'keep-alive',
  'X-Accel-Buffering': 'no',
});

export const SSE_HEARTBEAT = ': keep-alive\n\n';

export type AgentStreamEvent = AgentEvent;
export type AgentStreamEventType = AgentEventType;

export function isTerminalEvent(event: Pick<AgentEvent, 'type'>): boolean {
  return event.type === 'agent_complete' || event.type === 'agent_error' || event.type === 'agent_aborted';
}
