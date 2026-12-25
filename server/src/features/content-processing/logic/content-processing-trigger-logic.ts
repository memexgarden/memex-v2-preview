import type { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { recordOpenStageFailure } from "../utils/processing-requests";

export class ContentProcessingTriggerLogic extends Logic<
  Pick<FunctionHandlerDeps, "storage">,
  Record<string, never>
> {
  constructor(deps: Pick<FunctionHandlerDeps, "storage">) {
    super({ deps, initialState: {} });
  }

  /** A call that failed here can still run in the process that received it. */
  recordFailure(params: {
    requestId: string;
    stage: "auto_tagging" | "indexing";
    error: unknown;
  }): Effect.Effect<void, unknown> {
    return recordOpenStageFailure({
      deps: this.deps,
      ...params,
      openStatuses:
        params.stage === "auto_tagging" ? ["pending"] : ["pending", "running"],
    });
  }
}
