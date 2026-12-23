import { Effect } from "effect";
import { MEMEX_ACTION_CATALOG } from "./agent-action-catalog";
import { requireMemexActionInput } from "./agent-action-tree";
import type {
  ExecuteMemexActionInput,
  MemexActionDefinition,
  MemexActionId,
  MemexActionSurface,
  MemexMcpToolName,
} from "@app/common/features/agent-actions/types";

interface MemexActionExecutionRequest<TContext> {
  action: MemexActionDefinition;
  input: Record<string, unknown>;
  context: TContext;
}

export type MemexActionExecutor<TContext, TOutput> = (
  request: MemexActionExecutionRequest<TContext>,
) => TOutput | Promise<TOutput>;

export type MemexActionExecutorRegistry<TContext, TOutput> = Readonly<
  Partial<Record<MemexActionId, MemexActionExecutor<TContext, TOutput>>>
>;

export interface CompiledMemexMcpTarget<TContext, TOutput> {
  target: string;
  actions: readonly MemexActionDefinition[];
  executeAction: (
    request: ExecuteMemexActionInput & {
      toolName: MemexMcpToolName;
      surface: MemexActionSurface;
    },
    context: TContext,
  ) => Effect.Effect<TOutput, unknown>;
}

export interface CompileMemexMcpTargetInput<TContext, TOutput> {
  target: string;
  executors: MemexActionExecutorRegistry<TContext, TOutput>;
}

function getRegisteredExecutor<TContext, TOutput>(params: {
  actionId: MemexActionId;
  executors: MemexActionExecutorRegistry<TContext, TOutput>;
}): MemexActionExecutor<TContext, TOutput> | undefined {
  if (
    !Object.prototype.hasOwnProperty.call(params.executors, params.actionId)
  ) {
    return undefined;
  }

  const executor = params.executors[params.actionId];
  if (executor != null && typeof executor !== "function") {
    throw new Error(
      `Memex action executor must be a function: ${params.actionId}`,
    );
  }
  return executor;
}

export function compileMemexMcpTarget<TContext, TOutput>(
  input: CompileMemexMcpTargetInput<TContext, TOutput>,
): CompiledMemexMcpTarget<TContext, TOutput> {
  const target = input.target.trim();
  if (!target) {
    throw new Error("Memex MCP target name is required");
  }

  const executorById = new Map<
    string,
    {
      action: MemexActionDefinition;
      execute: MemexActionExecutor<TContext, TOutput>;
    }
  >();
  for (const action of MEMEX_ACTION_CATALOG) {
    if (
      action.bindings.mcp == null ||
      (action.targets != null && !action.targets.includes(target))
    ) {
      continue;
    }
    const execute = getRegisteredExecutor({
      actionId: action.id,
      executors: input.executors,
    });
    if (execute) {
      executorById.set(action.id, { action, execute });
    }
  }

  return Object.freeze({
    target,
    actions: Object.freeze(
      [...executorById.values()].map(({ action }) => action),
    ),
    executeAction: Effect.fnUntraced(function* (
      request: ExecuteMemexActionInput & {
        toolName: MemexMcpToolName;
        surface: MemexActionSurface;
      },
      context: TContext,
    ) {
      const compiled = executorById.get(request.actionId);
      if (!compiled) {
        return yield* Effect.fail(
          new Error(
            `Memex action ${request.actionId} has no executor for target ${target}`,
          ),
        );
      }
      const { action, execute } = compiled;
      const requiredTool = action.api.mcpToolName;
      if (request.toolName !== requiredTool) {
        return yield* Effect.fail(
          new Error(
            `${action.id} runs through the ${requiredTool} tool, not ${request.toolName}. Call ${requiredTool} with the same path and input.`,
          ),
        );
      }
      yield* Effect.try({
        try: () =>
          requireMemexActionInput(action, request.input, request.surface),
        catch: (error) => error,
      });

      return yield* Effect.tryPromise({
        try: async () => execute({ action, input: request.input, context }),
        catch: (error) => error,
      });
    }),
  });
}
