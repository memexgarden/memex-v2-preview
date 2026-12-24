import { Effect } from "effect";
import type {
  PromptTemplate,
  PromptTemplateCollectionId,
} from "@app/common/features/prompt-templates/storage/types";
import type { PromptTemplatesLogicDeps } from "./prompt-templates-logic-types";

/** Reads again when another account signs in, so that its list is the one that shows. */
export function readTemplatesEffect(
  { bgModules }: Pick<PromptTemplatesLogicDeps, "bgModules">,
  {
    collectionId,
    getAccountId,
  }: {
    collectionId: PromptTemplateCollectionId;
    getAccountId(): string | undefined;
  },
): Effect.Effect<PromptTemplate[] | null, unknown> {
  return Effect.gen(function* () {
    while (true) {
      const accountId = getAccountId();
      const read = yield* Effect.result(
        Effect.tryPromise({
          try: () =>
            bgModules.promptTemplates.getPromptTemplates({ collectionId }),
          catch: (error) => error,
        }),
      );
      if (getAccountId() === accountId) return yield* Effect.fromResult(read);
    }
  });
}
