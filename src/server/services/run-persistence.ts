import type { AgentRunRepository } from '../db/agent-run-repository';
import type { RunPersistencePort } from '@/ai/types/agent';

/**
 * Adapts the AI runtime's persistence port to D1 repositories. The runtime
 * never sees D1; this server-side adapter is the only bridge.
 */
export class RunPersistenceService implements RunPersistencePort {
  constructor(private readonly runs: AgentRunRepository) {}

  async markRunning(input: { runId: string; startedAt: number }): Promise<void> {
    await this.runs.markRunning(input);
  }

  async finishRun(input: Parameters<RunPersistencePort['finishRun']>[0]): Promise<void> {
    await this.runs.finishRun(input);
  }

  async isAbortRequested(runId: string): Promise<boolean> {
    return this.runs.isAbortRequested(runId);
  }

  async recordToolCall(input: Parameters<NonNullable<RunPersistencePort['recordToolCall']>>[0]): Promise<void> {
    await this.runs.recordToolCall(input);
  }

  async finishToolCall(input: Parameters<NonNullable<RunPersistencePort['finishToolCall']>>[0]): Promise<void> {
    await this.runs.finishToolCall(input);
  }
}
