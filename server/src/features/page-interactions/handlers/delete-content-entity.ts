import { Effect } from "effect";
import type {
  DeleteContentEntityInput,
  DeleteContentEntityOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { captureBackendSentryException } from "../../core/errors/process-error-handler";
import { attempt } from "../../core/utils/attempt";

export function deleteContentEntity(
  input: DeleteContentEntityInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<DeleteContentEntityOutput, unknown> {
  return attempt(() =>
    deps.pageInteractionsRuntimeWorkflow.deleteContentEntity({
      input,
      userId: deps.userId,
    }),
  ).pipe(
    Effect.tapError((error) =>
      Effect.promise(() =>
        captureBackendSentryException(error, {
          context: "page-interactions:delete-content-entity",
          extras: {
            kind: input?.kind,
            userId: deps.userId ?? undefined,
          },
        }),
      ),
    ),
  );
}

export const deleteContentEntityOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};
