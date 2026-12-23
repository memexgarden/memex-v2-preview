import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { markContentProcessingStageFailed } from "../utils/processing-requests";

export class ContentProcessingTriggerLogic extends Logic<
  Pick<FunctionHandlerDeps, "storage">,
  Record<string, never>
> {
  constructor(deps: Pick<FunctionHandlerDeps, "storage">) {
    super({ deps, initialState: {} });
  }

  async recordFailure(params: {
    requestId: string;
    stage: "auto_tagging" | "indexing";
    error: unknown;
  }): Promise<void> {
    const request = await this.deps.storage.contentProcessing.loadRequest(
      params.requestId,
    );
    const shouldFail =
      params.stage === "auto_tagging"
        ? request?.auto_tagging_status === "pending"
        : request?.indexing_status === "pending" ||
          request?.indexing_status === "running";

    if (shouldFail) {
      await markContentProcessingStageFailed({
        deps: this.deps,
        ...params,
      });
    }
  }
}
