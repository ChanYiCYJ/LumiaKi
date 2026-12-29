import { z } from 'zod';
import type { ToolContext, ToolDefinition, ToolExecutionResult, ToolRisk } from '../types/tool';

export type {
  ToolContext,
  ToolDefinition,
  ToolExecutionResult,
  ToolPermission,
  ToolRisk,
  ToolServices,
} from '../types/tool';

export type DefineToolInput<TInput, TData> = Omit<
  ToolDefinition<TInput, TData>,
  'jsonSchema' | 'execute'
> & {
  execute(input: TInput, ctx: ToolContext): Promise<ToolExecutionResult<TData>>;
  jsonSchema?: Record<string, unknown>;
};

/**
 * Zod 4 derives draft-2020-12 JSON Schema at runtime. Provider function calling
 * wants a plain object schema; strip the meta `$schema` field for widest
 * OpenAI-compatible compatibility.
 */
export function toolJsonSchema(schema: z.ZodType): Record<string, unknown> {
  try {
    const json = z.toJSONSchema(schema, {
      io: 'input',
      unrepresentable: 'any',
    }) as Record<string, unknown>;
    delete json.$schema;
    if (json.type !== 'object') {
      return {
        type: 'object',
        properties: { input: json },
        required: ['input'],
        additionalProperties: false,
      };
    }
    return json;
  } catch (error) {
    throw new Error(`无法把工具 Zod Schema 转为 JSON Schema: ${(error as Error).message}`);
  }
}

export function defineTool<TInput, TData = unknown>(
  input: DefineToolInput<TInput, TData>,
): ToolDefinition<TInput, TData> {
  if (!/^[a-z][a-z0-9_]{1,60}$/.test(input.name)) {
    throw new Error(`工具名必须是小写 snake_case: ${input.name}`);
  }
  if (!input.permissions.length) {
    throw new Error(`工具 ${input.name} 必须声明至少一个权限`);
  }
  return {
    ...input,
    jsonSchema: input.jsonSchema ?? toolJsonSchema(input.inputSchema),
  };
}

export function okResult<TData>(
  content: string,
  data?: TData,
  extras: {
    draft?: boolean;
    draftId?: string;
    published?: boolean;
    deleted?: boolean;
    approvalRequired?: boolean;
    approvalId?: string;
  } = {},
): ToolExecutionResult<TData> {
  return {
    ok: true,
    content,
    ...(data !== undefined ? { data } : {}),
    ...extras,
  };
}

export function errorResult(
  code: string,
  message: string,
  details?: unknown,
): ToolExecutionResult<never> {
  return {
    ok: false,
    content: `${message}${details ? `\n${JSON.stringify(details).slice(0, 1_000)}` : ''}`,
    error: { code, message, ...(details !== undefined ? { details } : {}) },
  };
}

export function isToolRisk(value: string): value is ToolRisk {
  return value === 'read' || value === 'draft_write' || value === 'high_risk';
}
