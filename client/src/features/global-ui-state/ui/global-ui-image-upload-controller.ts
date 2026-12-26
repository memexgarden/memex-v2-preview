import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { ExtGlobalUIState } from "../types";
import { fileToBase64 } from "@/features/core/utils/file-to-base64";
import type {
  ContentEntity,
  ImageContentEntity,
} from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { trackAccount } from "@/features/core/utils/track-account";
import { failOnThrow } from "../utils/fail-on-throw";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIImageUploadControllerDeps = Pick<
  GlobalUIPartDeps,
  | "bgModules"
  | "closedViewUpdates"
  | "ensureValidContext"
  | "events"
  | "getSignal"
  | "getState"
  | "reportContentProcessingError"
  | "setSharedState"
  | "withTabBlockingEffect"
>;

interface UploadImageParams {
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
}

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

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

  /** Returns the account that has the image. */
  uploadImage = (params: UploadImageParams): Promise<string | undefined> =>
    runBoundaryEffect(
      Effect.suspend(() =>
        this.deps.ensureValidContext()
          ? this.deps.withTabBlockingEffect(this.uploadCachedImage(params))
          : Effect.succeed(undefined),
      ),
    );

  private uploadCachedImage(
    params: UploadImageParams,
  ): Effect.Effect<string, unknown> {
    return Effect.gen({ self: this }, function* () {
      const isSameAccount = trackAccount(() => this.state);
      const userId = this.state.user?.id;
      return yield* failOnThrow(
        Effect.gen({ self: this }, function* () {
          const { file } = params;
          let base64String =
            params.base64String ??
            (file ? yield* attempt(() => fileToBase64(file)) : undefined);
          if (!isSameAccount()) {
            throw new Error("The account changed before the image upload");
          }

          if (!base64String) {
            throw new Error("No base64 string provided");
          }

          let mimeType = params.mimeType || file?.type || "image/webp";

          if (base64String.startsWith("data:")) {
            const matches = base64String.match(/^data:([^;]+);base64,(.+)$/);
            if (matches) {
              mimeType = matches[1];
              base64String = matches[2];
            } else {
              throw new Error("Invalid data URL format");
            }
          }

          const removeFromCache = this.addImageToCache(params);
          const bytes = base64String;
          const upload = yield* attempt(() =>
            this.deps.bgModules.imageSupport.uploadImage({
              id: params.imageId,
              bytes,
              mimeType,
              fileName: file?.name ?? "uploaded-image",
              description: params.description ?? "",
              originalUrl: params.originalUrl ?? "",
              isReference: params.isReference ?? false,
              sourceUrl: params.sourceUrl,
              sourceTitle: params.sourceTitle,
              progressEventId: params.progressEventId,
              ...(userId !== undefined && { expectedUserId: userId }),
            }),
          ).pipe(
            Effect.tapError(() =>
              Effect.sync(() => {
                if (isSameAccount()) {
                  this.deps.closedViewUpdates.apply(removeFromCache);
                }
              }),
            ),
          );
          return upload.userId;
        }),
      ).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            this.deps.reportContentProcessingError(error, "upload-image");
            if (this.signal.aborted || !isSameAccount()) return;
            this.deps.events.emitDetached({
              type: "showError",
              errorCategory: "red",
              message: "Error uploading image: " + (error as Error).message,
            } as ExtUIEvent);
          }),
        ),
      );
    }).pipe(Effect.uninterruptible);
  }

  /** Shows the image before the upload ends. Returns the step that undoes it. */
  private addImageToCache(params: UploadImageParams): () => void {
    const { imageId } = params;
    const previousImage = this.state.contentEntities[imageId];
    const optimisticImage = {
      id: imageId,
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
        [imageId]: optimisticImage,
      },
    });
    return () => {
      if (this.state.contentEntities[imageId] !== optimisticImage) return;
      const contentEntities: ExtGlobalUIState["contentEntities"] = {
        ...this.state.contentEntities,
      };
      if (previousImage) {
        contentEntities[imageId] = previousImage;
      } else {
        delete contentEntities[imageId];
      }
      this.deps.setSharedState({ contentEntities });
    };
  }
}
