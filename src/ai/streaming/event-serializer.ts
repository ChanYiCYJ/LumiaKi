import type { AgentEvent } from '../types/events';

export function serializeAgentEvent(event: AgentEvent): string {
  return [
    `id: ${event.sequence}`,
    `event: ${event.type}`,
    `data: ${JSON.stringify(event)}`,
    '',
    '',
  ].join('\n');
}

export function serializeNamedEvent(eventName: string, data: unknown): string {
  return `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
}

export interface ParsedSseEvent {
  id?: string;
  event?: string;
  data: string;
}

/**
 * Small parser used by protocol tests and non-browser clients. It follows SSE
 * framing (blank-line separated events) and ignores comment/heartbeat lines.
 */
export function parseSseFrames(input: string): ParsedSseEvent[] {
  const out: ParsedSseEvent[] = [];
  const frames = input.replace(/\r\n/g, '\n').split('\n\n');
  for (const frame of frames) {
    const dataLines: string[] = [];
    let id: string | undefined;
    let event: string | undefined;
    for (const line of frame.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon >= 0 ? line.slice(0, colon) : line;
      const value = colon >= 0 ? line.slice(colon + 1).replace(/^ /, '') : '';
      if (field === 'data') dataLines.push(value);
      else if (field === 'event') event = value;
      else if (field === 'id') id = value;
    }
    if (dataLines.length > 0) {
      out.push({ ...(id ? { id } : {}), ...(event ? { event } : {}), data: dataLines.join('\n') });
    }
  }
  return out;
}
