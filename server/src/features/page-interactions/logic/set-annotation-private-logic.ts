import { Logic } from "@app/common/features/core/logic/logic";
import type {
  SetAnnotationPrivateInput,
  SetAnnotationPrivateOutput,
} from "@app/common/features/page-interactions/handlers/types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import type { BackendStorageModules } from "~/features/core/types";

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

  async execute(params: {
    input: SetAnnotationPrivateInput;
    userId: string | null;
    syncSearchContentUserIds: (contentId: string) => Promise<void>;
  }): Promise<SetAnnotationPrivateOutput> {
    const { input, userId } = params;
    if (!userId) {
      throw new Error("Authentication required");
    }

    const annotationId =
      typeof input?.annotationId === "string" ? input.annotationId.trim() : "";
    if (!annotationId || typeof input?.isPrivate !== "boolean") {
      throw new Error("annotationId and isPrivate are required");
    }

    const storage = this.deps.storage.pageInteractions;
    const libraryRow = await storage.lookupUserLibraryRowByAnyId({
      userId,
      idOrContentId: annotationId,
    });
    const resolvedAnnotationId =
      libraryRow?.content_id ??
      (isUuidString(annotationId) ? annotationId : undefined);
    if (!resolvedAnnotationId) {
      throw new Error(`Annotation not found or not writable: ${annotationId}`);
    }

    const entity = await storage.getStoredContentEntity({
      contentEntityId: resolvedAnnotationId,
    });
    if (!entity || entity.type !== "annotation" || entity.user_id !== userId) {
      throw new Error(`Annotation not found or not writable: ${annotationId}`);
    }

    await storage.setAnnotationPrivate({
      annotationId: resolvedAnnotationId,
      isPrivate: input.isPrivate,
    });
    await params.syncSearchContentUserIds(resolvedAnnotationId);

    return { success: true };
  }
}
