import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { ProviderRuntimeTaskLogic } from "~/features/ai-runtime/logic/provider-runtime-task-logic";
import type { AiRuntimeWorkflow, BackendLogicProps } from "../handlers/types";

export function createProviderRuntimeTaskExecutor(
  services: BackendLogicProps<never, "providerRuntime">["services"],
): AiRuntimeWorkflow["executeProviderRuntimeTask"] {
  const aiRuntimeLogic = new ProviderRuntimeTaskLogic({
    services,
  });
  return (params) =>
    runBoundaryEffect(aiRuntimeLogic.executeProviderRuntimeTask(params), {
      signal: params.signal,
    });
}
