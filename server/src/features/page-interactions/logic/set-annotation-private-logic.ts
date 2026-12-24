import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  SetAnnotationPrivateInput,
  SetAnnotationPrivateOutput,
} from "@app/common/features/page-interactions/handlers/types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import type { BackendStorageModules } from "~/features/core/types";
import { attempt } from "../../core/utils/attempt";

type SetAnnotationPrivateLogicDeps = {
  storage: Pick<BackendStorageModules, "pageInteractions">;
};

export class SetAnnotationPrivateLogic extends Logic<
  SetAnnotationPrivateLogicDeps,
  Record<string, never>
> {
  constructor(deps: SetAnnotationPrivateLogicDeps) {
    super({ deps, initialState: {} });
  }

  execute(params: {
    input: SetAnnotationPrivateInput;
    userId: string | null;
    syncSearchContentUserIds: (contentId: string) => Promise<void>;
  }): Effect.Effect<SetAnnotationPrivateOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { input, userId } = params;
      if (!userId) {
        return yield* Effect.fail(new Error("Authentication required"));
      }

      const annotationId =
        typeof input?.annotationId === "string"
          ? input.annotationId.trim()
          : "";
      if (!annotationId || typeof input?.isPrivate !== "boolean") {
        return yield* Effect.fail(
          new Error("annotationId and isPrivate are required"),
        );
      }

      const storage = this.deps.storage.pageInteractions;
      const libraryRow = yield* attempt(() =>
        storage.lookupUserLibraryRowByAnyId({
          userId,
          idOrContentId: annotationId,
        }),
      );
      const resolvedAnnotationId =
        libraryRow?.content_id ??
        (isUuidString(annotationId) ? annotationId : undefined);
      const entity = resolvedAnnotationId
        ? yield* attempt(() =>
            storage.getStoredContentEntity({
              contentEntityId: resolvedAnnotationId,
            }),
          )
        : null;
      if (
        !resolvedAnnotationId ||
        entity?.type !== "annotation" ||
        entity.user_id !== userId
      ) {
        return yield* Effect.fail(
          new Error(`Annotation not found or not writable: ${annotationId}`),
        );
      }

      yield* attempt(() =>
        storage.setAnnotationPrivate({
          annotationId: resolvedAnnotationId,
          isPrivate: input.isPrivate,
        }),
      );
      yield* attempt(() =>
        params.syncSearchContentUserIds(resolvedAnnotationId),
      );

      return { success: true };
    });
  }
}
