import type { GetContentReferencesOutput } from "@app/common/features/page-interactions/handlers/types";
import { runHandlerEffect } from "~/features/core/handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { GetContentReferencesLogic } from "../logic/get-content-references-logic";

export { GetContentReferencesLogic };

export async function getReferencesForContentId(
  input: Parameters<GetContentReferencesLogic["getReferences"]>[0]["input"],
  deps: FunctionHandlerDeps,
): Promise<GetContentReferencesOutput> {
  return runHandlerEffect(
    deps.pageInteractionsRuntimeWorkflow.getReferencesForContentId({
      input,
      userId: deps.userId,
    }),
    deps.request,
  );
}

export async function getReferencedContentForContentId(
  input: Parameters<
    GetContentReferencesLogic["getReferencedContent"]
  >[0]["input"],
  deps: FunctionHandlerDeps,
): Promise<GetContentReferencesOutput> {
  return runHandlerEffect(
    deps.pageInteractionsRuntimeWorkflow.getReferencedContentForContentId({
      input,
      userId: deps.userId,
    }),
    deps.request,
  );
}

export const getContentReferencesOptions: FunctionHandlerOptions = {
  demoAccess: "read",
  anonymousAccessAllowed: true,
};
