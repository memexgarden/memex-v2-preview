import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  PatchContentEntityMetadataInput,
  PatchContentEntityMetadataOutput,
} from "@app/common/features/page-interactions/handlers/types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import type { BackendStorageModules } from "~/features/core/types";
import { attempt } from "../../core/utils/attempt";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type PatchContentEntityMetadataLogicDeps = {
  storage: Pick<BackendStorageModules, "pageInteractions">;
};

export class PatchContentEntityMetadataLogic extends Logic<
  PatchContentEntityMetadataLogicDeps,
  Record<string, never>
> {
  constructor(deps: PatchContentEntityMetadataLogicDeps) {
    super({ deps, initialState: {} });
  }

  execute(params: {
    input: PatchContentEntityMetadataInput;
    userId: string | null;
    syncSearchContentUserIds: (
      contentId: string,
    ) => Effect.Effect<void, unknown>;
  }): Effect.Effect<PatchContentEntityMetadataOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { input, userId } = params;
      if (!userId) {
        return yield* Effect.fail(new Error("Authentication required"));
      }

      const contentEntityId =
        typeof input?.contentEntityId === "string"
          ? input.contentEntityId.trim()
          : "";
      if (!isUuidString(contentEntityId) || !isPlainRecord(input?.patch)) {
        return yield* Effect.fail(
          new Error("contentEntityId and patch are required"),
        );
      }

      const storage = this.deps.storage.pageInteractions;
      const entity = yield* attempt(() =>
        storage.getStoredContentEntity({ contentEntityId }),
      );
      if (!entity || entity.user_id !== userId) {
        return yield* Effect.fail(
          new Error(`Content entity not found for id ${contentEntityId}`),
        );
      }

      const previousPrivate = isPlainRecord(entity.metadata)
        ? entity.metadata.private
        : undefined;

      yield* attempt(() =>
        storage.patchContentEntityMetadata({
          contentEntityId,
          patch: input.patch,
        }),
      );

      if (
        "private" in input.patch &&
        input.patch.private !== undefined &&
        JSON.stringify(previousPrivate) !== JSON.stringify(input.patch.private)
      ) {
        yield* params.syncSearchContentUserIds(contentEntityId);
      }

      return { success: true };
    });
  }
}
