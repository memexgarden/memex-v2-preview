import type {
  SetAnnotationPrivateInput,
  SetAnnotationPrivateOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export async function setAnnotationPrivate(
  input: SetAnnotationPrivateInput,
  deps: FunctionHandlerDeps,
): Promise<SetAnnotationPrivateOutput> {
  return deps.pageInteractionsRuntimeWorkflow.setAnnotationPrivate({
    input,
    userId: deps.userId,
    syncSearchContentUserIds: (contentId) =>
      deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
        deps,
        contentId,
      }),
  });
}

export const setAnnotationPrivateOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};
