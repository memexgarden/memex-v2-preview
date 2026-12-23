import type { BackendLogicProps } from "../../core/logic/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

export type SearchRerankLogicDeps = BackendLogicProps<
  never,
  "backendSentry" | "logger" | "openRouter" | "providerRuntime"
> & {
  aiBillingWorkflow: FunctionHandlerDeps["aiBillingWorkflow"];
  executeProviderRuntimeTask: FunctionHandlerDeps["searchRuntimeWorkflow"]["executeProviderRuntimeTask"];
};
