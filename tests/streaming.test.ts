import { describe, expect, it } from 'vitest';
import { AgentEventEmitter, AgentEventQueue } from '@/ai/runtime/agent-events';
import { createSseResponse } from '@/ai/streaming/stream-adapter';
import { parseSseFrames, serializeAgentEvent } from '@/ai/streaming/event-serializer';
import type { AgentEvent } from '@/ai/types/events';

function startEvent(runId = 'run-1'): AgentEvent {
  return {
    type: 'agent_start',
    runId,
    sequence: 1,
    timestamp: 1,
    payload: { mode: 'auto', providerId: 'p', modelId: 'm', conversationId: 'c' },
  };
}

function completeEvent(runId = 'run-1'): AgentEvent {
  return {
    type: 'agent_complete',
    runId,
    sequence: 2,
    timestamp: 2,
    payload: {
      status: 'completed',
      content: 'done',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, totalTokens: 2 },
      turns: 1,
      toolCalls: 0,
    },
  };
}

describe('unified AgentEvent SSE protocol', () => {
  it('serializes event type/id/data and round-trips through the SSE frame parser', () => {
    const event = startEvent();
    const frames = parseSseFrames(serializeAgentEvent(event));
    expect(frames).toHaveLength(1);
    expect(frames[0]?.event).toBe('agent_start');
    expect(frames[0]?.id).toBe('1');
    expect(JSON.parse(frames[0]!.data)).toEqual(event);
  });

  it('streams the queue as text/event-stream and closes on a terminal event', async () => {
    const queue = new AgentEventQueue();
    const response = createSseResponse(queue, { heartbeatMs: 60_000 });
    queue.push(startEvent());
    queue.push(completeEvent());
    queue.close();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const text = await response.text();
    const frames = parseSseFrames(text);
    expect(frames.map((frame) => frame.event)).toEqual(['agent_start', 'agent_complete']);
    expect(JSON.parse(frames[1]!.data)).toEqual(completeEvent());
  });

  it('auto-sequences emitter events in order for the queue', async () => {
    const emitter = new AgentEventEmitter('ordered-run');
    const queue = new AgentEventQueue();
    emitter.subscribe((event) => queue.push(event));
    await emitter.emit({ type: 'agent_start', payload: { mode: 'fast', providerId: 'p', modelId: 'm' } });
    await emitter.emit({ type: 'assistant_delta', payload: { delta: 'x' } });
    queue.close();
    const events: AgentEvent[] = [];
    for await (const event of queue) events.push(event);
    expect(events.map((event) => event.sequence)).toEqual([1, 2]);
    expect(events[0]?.runId).toBe('ordered-run');
  });
});
