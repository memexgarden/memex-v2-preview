import type { ExtGlobalUIState } from "../types";
import { fileToBase64 } from "@/features/core/utils/file-to-base64";
import type {
  ContentEntity,
  ImageContentEntity,
} from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { CachedContentEntity } from "@/features/core/utils/content-entity-cache";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIImageUploadControllerDeps = Pick<
  GlobalUIPartDeps,
  | "bgModules"
  | "ensureValidContext"
  | "events"
  | "getSignal"
  | "getState"
  | "reportContentProcessingError"
  | "setSharedState"
  | "withTabBlocking"
>;

/**
 * Uploads an image entity with an optimistic cache entry, and removes the
 * entry again when the upload fails.
 */
export class GlobalUIImageUploadController {
  constructor(private readonly deps: GlobalUIImageUploadControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  uploadImage = async (params: {
    imageId: ContentEntity["id"];
    file?: File;
    base64String?: string;
    mimeType?: string;
    description?: string;
    originalUrl?: string;
    isReference?: boolean;
    sourceUrl?: string;
    sourceTitle?: string;
    progressEventId?: string;
  }): Promise<void> => {
    if (!this.deps.ensureValidContext()) {
      return;
    }
    let previousImage: CachedContentEntity | undefined;
    let optimisticImage: ImageContentEntity | undefined;
    try {
      return await this.deps.withTabBlocking(async () => {
        let base64String =
          params.base64String ??
          (params.file ? await fileToBase64(params.file) : undefined);

        if (!base64String) {
          throw new Error("No base64 string provided");
        }

        let mimeType = params.mimeType || params.file?.type || "image/webp";

        if (base64String.startsWith("data:")) {
          const matches = base64String.match(/^data:([^;]+);base64,(.+)$/);
          if (matches) {
            mimeType = matches[1];
            base64String = matches[2];
          } else {
            throw new Error("Invalid data URL format");
          }
        }

        previousImage = this.state.contentEntities[params.imageId];
        optimisticImage = {
          id: params.imageId,
          type: "image",
          userId: this.state.user?.id || "",
          originalUrl: params.base64String ?? undefined,
          description: params.description ?? "",
          sourceUrl: params.sourceUrl,
          sourceTitle: params.sourceTitle,
          tag_ids: [],
          created_at: Date.now(),
          updated_at: Date.now(),
        } as ImageContentEntity;
        this.deps.setSharedState({
          contentEntities: {
            ...this.state.contentEntities,
            [params.imageId]: optimisticImage,
          },
        });

        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user uploads this image, so the upload must finish after cleanup.
        await this.deps.bgModules.imageSupport.uploadImage({
          id: params.imageId,
          bytes: base64String,
          mimeType,
          fileName: params.file?.name ?? "uploaded-image",
          description: params.description ?? "",
          originalUrl: params.originalUrl ?? "",
          isReference: params.isReference ?? false,
          sourceUrl: params.sourceUrl,
          sourceTitle: params.sourceTitle,
          progressEventId: params.progressEventId,
        });
      });
    } catch (error) {
      this.deps.reportContentProcessingError(error, "upload-image");
      if (this.signal.aborted) throw error;
      if (
        optimisticImage != null &&
        this.state.contentEntities[params.imageId] === optimisticImage
      ) {
        const contentEntities: ExtGlobalUIState["contentEntities"] = {
          ...this.state.contentEntities,
        };
        if (previousImage) {
          contentEntities[params.imageId] = previousImage;
        } else {
          delete contentEntities[params.imageId];
        }
        this.deps.setSharedState({ contentEntities });
      }
      this.deps.events.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: "Error uploading image: " + (error as Error).message,
      } as ExtUIEvent);
      throw error;
    }
  };
}
