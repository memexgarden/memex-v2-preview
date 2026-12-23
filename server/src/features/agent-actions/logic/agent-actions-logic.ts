import { Logic } from "@app/common/features/core/logic/logic";
import { Effect } from "effect";
import type {
  ExecuteMemexActionInput,
  ExecuteMemexActionOutput,
} from "@app/common/features/agent-actions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  executeAccountActionWorkflow,
  isAccountActionId,
} from "../utils/execute-account-actions";
import { isAgentReadAction } from "../utils/agent-read-actions";
import { executeActionWorkflow } from "../utils/execute-action";

export class AgentActionsLogic extends Logic<
  FunctionHandlerDeps,
  Record<string, never>
> {
  constructor(deps: FunctionHandlerDeps) {
    super({ deps, initialState: {} });
  }

  execute(
    request: ExecuteMemexActionInput,
  ): Effect.Effect<ExecuteMemexActionOutput, unknown> {
    const isRead = isAgentReadAction(request.actionId);
    const work = Effect.gen({ self: this }, function* () {
      // MCP and execute-action dispatch these directly, bypassing the
      // manage-x-developer-credentials function's session check.
      if (
        !this.deps.isServiceRequest &&
        (request.actionId === "x.credentials.status" ||
          request.actionId === "x.credentials.prepare" ||
          request.actionId === "x.credentials.save")
      ) {
        const auth = yield* Effect.tryPromise({
          try: () =>
            this.deps.mcpRuntimeWorkflow.resolveServerVerifiedRequestUser({
              request: this.deps.request,
              deps: this.deps,
            }),
          catch: (error) => error,
        });
        if (!auth.ok || auth.userId !== this.deps.userId) {
          return yield* Effect.fail(
            Object.assign(
              new Error("A verified session is required for X credentials"),
              { httpStatus: 401 },
            ),
          );
        }
      }
      if (isAccountActionId(request.actionId)) {
        return yield* executeAccountActionWorkflow(request, this.deps);
      }
      if (isRead) {
        return yield* Effect.tryPromise({
          try: (signal) =>
            executeActionWorkflow(request, this.withReadOwner(signal)),
          catch: (error) => error,
        });
      }
      // Legacy Promise-based actions include user writes, so keep them
      // uninterruptible (Rule W) until converted individually.
      return yield* Effect.tryPromise({
        try: () => executeActionWorkflow(request, this.deps),
        catch: (error) => error,
      }).pipe(Effect.uninterruptible);
    });
    // Rule W: an accepted write also owns the checks that run before it.
    return isRead ? work : work.pipe(Effect.uninterruptible);
  }

  /** Lets the nested calls of a read stop with it, on every runtime. */
  private withReadOwner(signal: AbortSignal): FunctionHandlerDeps {
    const { invokeRegisteredFunction } = this.deps;
    return {
      ...this.deps,
      invokeRegisteredFunction:
        invokeRegisteredFunction &&
        ((name, input, options) =>
          invokeRegisteredFunction(name, input, { ...options, signal })),
    };
  }
}
