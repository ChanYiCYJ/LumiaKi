import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { OpenAICompatibleClient } from '@/ai/providers/openai-compatible';
import { AiAbortError, ProviderHttpError } from '@/ai/providers/provider-interface';
import type { GatewayStreamEvent } from '@/ai/types/provider';

interface TestUpstream {
  server: http.Server;
  baseUrl: string;
  requests: Array<Record<string, unknown>>;
}

const servers: http.Server[] = [];

async function startServer(
  handler: (body: Record<string, unknown>, req: http.IncomingMessage, res: http.ServerResponse, index: number) => void,
): Promise<TestUpstream> {
  const requests: Array<Record<string, unknown>> = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        // invalid JSON still reaches the handler
      }
      requests.push(body);
      handler(body, req, res, requests.length);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return { server, baseUrl: `http://127.0.0.1:${port}/v1`, requests };
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function collect(iterator: AsyncIterable<GatewayStreamEvent>): Promise<GatewayStreamEvent[]> {
  const events: GatewayStreamEvent[] = [];
  for await (const event of iterator) events.push(event);
  return events;
}

const baseRequest = {
  apiKey: 'unit-key',
  model: 'test-model',
  messages: [{ role: 'user' as const, content: 'hello' }],
  temperature: 0.2,
  maxOutputTokens: 100,
  timeoutMs: 5_000,
};

describe('OpenAICompatibleClient SSE parsing', () => {
  it('parses text, reasoning, streamed tool calls, usage and finish frames', async () => {
    const upstream = await startServer((_body, _req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const frames = [
        { choices: [{ delta: { role: 'assistant', content: '' } }] },
        { choices: [{ delta: { content: 'Hi ' } }] },
        { choices: [{ delta: { reasoning_content: 'think' } }] },
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: 'call_1', function: { name: 'search_posts', arguments: '{"q":' } },
                ],
              },
            },
          ],
        },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"hi"}' } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        {
          choices: [],
          usage: {
            prompt_tokens: 11,
            completion_tokens: 7,
            total_tokens: 18,
            prompt_tokens_details: { cached_tokens: 3 },
          },
        },
      ];
      for (const frame of frames) res.write(`data: ${JSON.stringify(frame)}\n\n`);
      res.end('data: [DONE]\n\n');
    });
    const events = await collect(
      new OpenAICompatibleClient().stream({
        ...baseRequest,
        baseUrl: upstream.baseUrl,
        tools: [
          {
            name: 'search_posts',
            description: 'search',
            parameters: { type: 'object', properties: {} },
          },
        ],
      }),
    );
    expect(events.filter((event) => event.type === 'text_delta').map((event) => event.text).join('')).toBe('Hi ');
    expect(events.filter((event) => event.type === 'thinking_delta').map((event) => event.text).join('')).toBe('think');
    const toolDeltas = events.filter((event) => event.type === 'tool_call_delta');
    expect(toolDeltas.map((event) => event.argumentsDelta).join('')).toBe('{"q":"hi"}');
    expect(toolDeltas[0]?.type === 'tool_call_delta' && toolDeltas[0].id).toBe('call_1');
    expect(events).toContainEqual({
      type: 'usage',
      usage: {
        inputTokens: 11,
        outputTokens: 7,
        totalTokens: 18,
        cacheReadTokens: 3,
      },
    });
    expect(events).toContainEqual({ type: 'finish', finishReason: 'tool_calls' });
    expect(events.at(-1)).toEqual({ type: 'done' });
    expect(upstream.requests[0]?.stream_options).toEqual({ include_usage: true });
    const sentMessages = upstream.requests[0]?.messages as Array<{ content: string }> | undefined;
    expect(sentMessages?.[0]?.content).toBe('hello');
  });

  it('retries once without stream_options when a compatible gateway rejects it', async () => {
    const upstream = await startServer((body, _req, res, index) => {
      if (index === 1 && body.stream_options) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'stream_options is not supported' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'retry ok' } }] })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
    const events = await collect(
      new OpenAICompatibleClient().stream({ ...baseRequest, baseUrl: upstream.baseUrl }),
    );
    expect(events.filter((event) => event.type === 'text_delta').map((event) => event.text).join('')).toBe('retry ok');
    expect(upstream.requests).toHaveLength(2);
    expect(upstream.requests[0]?.stream_options).toBeDefined();
    expect(upstream.requests[1]?.stream_options).toBeUndefined();
  });

  it('maps non-2xx responses to a safe provider error without leaking the API key', async () => {
    const upstream = await startServer((_body, _req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid credentials' } }));
    });
    let error: unknown;
    try {
      await collect(new OpenAICompatibleClient().stream({ ...baseRequest, baseUrl: upstream.baseUrl }));
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ProviderHttpError);
    expect((error as Error).message).toContain('401');
    expect((error as Error).message).not.toContain('unit-key');
  });

  it('aborts the provider fetch when the caller signal is aborted', async () => {
    const upstream = await startServer((_body, _req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'partial' } }] })}\n\n`);
      // Intentionally leave the stream open; the client must abort the fetch.
    });
    const controller = new AbortController();
    const iterator = new OpenAICompatibleClient().stream({
      ...baseRequest,
      baseUrl: upstream.baseUrl,
      signal: controller.signal,
    })[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.done).toBe(false);
    controller.abort();
    await expect(iterator.next()).rejects.toBeInstanceOf(AiAbortError);
  });
});
