import { Effect } from "effect";
import { fetchPublicWebPageContent } from "./fetch-public-url-content";
import type {
  ContentEntity,
  FunctionHandlerDeps,
  PageEntity,
  SubstackPostEntity,
} from "./save-content-entity-shared";
import type {
  SaveContentHydration,
  SaveContentHydrationInput,
} from "./save-content-hydration-types";
import { shouldPreserveVerifiedWebPayload } from "./should-preserve-verified-web-payload";

export function hydrateWebContentForSave(
  params: Omit<SaveContentHydrationInput, "contentType"> & {
    contentType: "web" | "substack";
    pageContentValidated: boolean;
    deps: Pick<FunctionHandlerDeps, "pageInteractionsRuntimeWorkflow">;
  },
): Effect.Effect<SaveContentHydration, unknown> {
  return Effect.gen(function* () {
    const { payload, contentType, existingEntity, pageContentValidated, deps } =
      params;
    const existingWebEntity =
      existingEntity?.type === contentType &&
      (!payload.requireSharedWebPage ||
        (existingEntity.user_id == null &&
          existingEntity.public_web_scope === "shared-public-web"))
        ? existingEntity
        : null;
    const incomingPageLikeEntity = params.entityData as Partial<
      PageEntity | SubstackPostEntity
    >;
    const entityData: Partial<ContentEntity> =
      pageContentValidated ||
      shouldPreserveVerifiedWebPayload(incomingPageLikeEntity)
        ? {
            ...existingWebEntity,
            ...incomingPageLikeEntity,
          }
        : yield* deps.pageInteractionsRuntimeWorkflow.preparation.hydrateWebEntityForSave(
            {
              incomingEntity: incomingPageLikeEntity,
              existingEntity: existingWebEntity,
              type: contentType,
              fetchPublicWebPageContent: fetchPublicWebPageContent,
            },
          );
    return {
      entityData,
      ...(entityData.type === "substack" ? { contentType: "substack" } : {}),
    };
  });
}
