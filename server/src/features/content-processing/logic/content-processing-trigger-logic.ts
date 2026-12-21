import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { markContentProcessingStageFailed } from "../utils/processing-requests";

export class ContentProcessingTriggerLogic {
  constructor(private readonly deps: Pick<FunctionHandlerDeps, "storage">) {}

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
