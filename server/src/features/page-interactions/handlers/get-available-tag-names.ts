import type { GetAvailableTagNamesOutput } from "@app/common/features/page-interactions/handlers/types";
import { runHandlerEffect } from "~/features/core/handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export async function getAvailableTagNames(
  _payload: Record<string, never>,
  deps: FunctionHandlerDeps,
): Promise<GetAvailableTagNamesOutput> {
  const { userId } = deps;
  if (!userId) {
    throw new Error("Authentication required");
  }

  const { tagNames } = await runHandlerEffect(
    deps.pageInteractionsRuntimeWorkflow.listAvailableTags({}, deps),
    deps.request,
  );
  return { tagNames };
}

export const getAvailableTagNamesOptions: FunctionHandlerOptions = {
  demoAccess: "read",
  requiresAuth: true,
};
