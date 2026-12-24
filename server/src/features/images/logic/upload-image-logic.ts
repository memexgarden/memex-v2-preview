import { Effect, Schedule } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  UploadImageInput,
  UploadImageOutput,
} from "@app/common/features/images/types";
import type { SaveContentInput } from "@app/common/features/page-interactions/handlers/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { BackendServicesModules } from "../../core/types";
import { sniffRasterImageMimeType } from "~/features/core/utils/raster-image/types";
import {
  ImageAnalysisPlugin,
  type ImageAnalysisDeps,
} from "./image-analysis-plugin";
import type { ImagesStorageInterface } from "../storage/types";
import { ObjectStorageError } from "@app/common/features/object-storage/types";
import {
  MAX_IMAGE_DIMENSION,
  UPLOAD_IMAGE_MIME_TYPE,
  UPLOAD_IMAGE_QUALITY_PERCENT,
} from "@app/common/features/image-compression/types";

function normalizeImageMimeType(
  candidate: string | null | undefined,
): string | null {
  if (!candidate) {
    return null;
  }

  const normalized = candidate.split(";")[0].trim().toLowerCase();
  if (normalized === "image/jpg") {
    return "image/jpeg";
  }
  if (
    normalized === "image/jpeg" ||
    normalized === "image/png" ||
    normalized === "image/webp" ||
    normalized === "image/gif"
  ) {
    return normalized;
  }

  return null;
}

function fallbackDescription(input: UploadImageInput): string {
  const explicitDescription = input.description?.trim();
  if (explicitDescription && explicitDescription.length > 0) {
    return explicitDescription;
  }

  const sourceTitle = input.sourceTitle?.trim();
  if (sourceTitle && sourceTitle.length > 0) {
    return sourceTitle;
  }
  return "Uploaded image";
}

function isTransformedImageFetchError(error: unknown): boolean {
  return (
    error instanceof ObjectStorageError ||
    (error instanceof Error &&
      error.message.startsWith("Failed to fetch transformed storage image"))
  );
}

function isUserProvisioningDelayError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error != null && "message" in error
        ? String(error.message)
        : String(error);

  return (
    message.includes("content_entities_user_id_fkey") ||
    message.includes("user_content_entities_user_id_fkey") ||
    message.includes("user_profiles_id_fkey")
  );
}

type UploadImageDeps = {
  images: ImagesStorageInterface;
  services: ImageAnalysisDeps["services"] &
    Pick<BackendServicesModules, "backendSentry" | "logger">;
};

export class UploadImageLogic extends Logic<
  UploadImageDeps,
  Record<string, never>,
  never,
  { analysis: ImageAnalysisPlugin }
> {
  constructor(deps: UploadImageDeps) {
    super({
      deps,
      initialState: {},
      plugins: {
        analysis: ({ images, services }) =>
          new ImageAnalysisPlugin({ services, storage: images }),
      },
    });
  }

  private normalizeUploadedImage(
    storagePath: string,
  ): Effect.Effect<void, unknown> {
    const { images, services } = this.deps;
    return Effect.gen(function* () {
      const transformed = yield* Effect.tryPromise({
        try: (signal) =>
          services.images.tryFetchTransformedImageAsset({
            sourceUrl: images.getTransformedImageUrl(storagePath, {
              width: MAX_IMAGE_DIMENSION,
              height: MAX_IMAGE_DIMENSION,
              resize: "contain",
              quality: UPLOAD_IMAGE_QUALITY_PERCENT,
            }),
            timeoutMs: 15_000,
            signal,
          }),
        catch: (error) => error,
      });
      if (!transformed.ok) {
        return yield* Effect.fail(
          new Error(`Cloud image compression failed: ${transformed.status}`),
        );
      }
      const bytes = Buffer.from(transformed.bytesBase64, "base64");
      if (
        transformed.mimeType !== UPLOAD_IMAGE_MIME_TYPE ||
        sniffRasterImageMimeType(bytes) !== UPLOAD_IMAGE_MIME_TYPE
      ) {
        return yield* Effect.fail(
          new Error("Cloud image compression did not return WebP"),
        );
      }
      yield* Effect.tryPromise({
        try: () =>
          images.uploadImageAsset({
            storagePath,
            bytes,
            contentType: UPLOAD_IMAGE_MIME_TYPE,
          }),
        catch: (error) => error,
      });
    });
  }

  private describeUploadedImage(params: {
    storagePath: string;
    mimeType: string;
    bytesBase64: string;
  }): Effect.Effect<string | undefined> {
    const { analysis } = this.plugins;
    return analysis
      .analyzeTransformedStorageImage({ path: params.storagePath })
      .pipe(
        Effect.catch((error) =>
          isTransformedImageFetchError(error)
            ? analysis.describeImage({
                mimeType: params.mimeType,
                bytesBase64: params.bytesBase64,
              })
            : Effect.fail(error),
        ),
        // The upload continues with the fallback description.
        Effect.catch(() => Effect.succeed(undefined)),
      );
  }

  private saveDirectly(params: {
    id: string;
    userId: string;
    metadata: Parameters<
      ImagesStorageInterface["upsertContentEntity"]
    >[0]["metadata"];
  }): Effect.Effect<void, unknown> {
    const { images } = this.deps;
    const { id, userId, metadata } = params;
    return Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: () => images.upsertContentEntity({ id, userId, metadata }),
        catch: (error) => error,
      });
      yield* Effect.tryPromise({
        try: () => images.upsertUserContentEntity({ id, userId }),
        catch: (error) => error,
      });
    }).pipe(
      Effect.retry({
        while: isUserProvisioningDelayError,
        times: 49,
        schedule: Schedule.spaced("200 millis"),
      }),
    );
  }

  /** An accepted upload finishes, also when its caller stops. */
  execute(params: {
    input: UploadImageInput;
    userId: string | null;
    saveContentEntity: (
      input: SaveContentInput,
    ) => ReturnType<
      FunctionHandlerDeps["sharingRuntimeWorkflow"]["saveContentEntity"]
    >;
    syncSearchContentUserIds: (contentId: string) => Promise<void>;
  }): Effect.Effect<UploadImageOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { input, userId } = params;
      const { services } = this.deps;
      if (!userId) {
        return yield* Effect.fail(new Error("User must be authenticated"));
      }
      if (!input.id) {
        return yield* Effect.fail(new Error("No image ID provided in input"));
      }

      const storagePath = `images/${userId}/${input.id}`;

      if (!input.bytesBase64 || input.bytesBase64.length === 0) {
        return yield* Effect.fail(new Error("bytesBase64 is empty or missing"));
      }

      const buffer = Buffer.from(input.bytesBase64, "base64");

      if (buffer.length === 0) {
        return yield* Effect.fail(
          new Error("Buffer is empty after base64 decoding"),
        );
      }

      const originalContentType = normalizeImageMimeType(input.mimeType);
      const detectedType = sniffRasterImageMimeType(buffer);
      if (!originalContentType || originalContentType !== detectedType) {
        return yield* Effect.fail(
          new Error("Image contents do not match a supported image type"),
        );
      }
      let contentType: string = originalContentType;

      yield* Effect.tryPromise({
        try: () =>
          this.deps.images.uploadImageAsset({
            storagePath,
            bytes: buffer,
            contentType: originalContentType,
          }),
        catch: (error) => error,
      });

      if (input.normalizeImage === true) {
        contentType = yield* this.normalizeUploadedImage(storagePath).pipe(
          Effect.as(UPLOAD_IMAGE_MIME_TYPE),
          Effect.catch((error) =>
            Effect.sync(() => {
              services.backendSentry.captureException(error, {
                context: "upload-image:cloud-compression",
                extras: {
                  userId,
                  imageId: input.id,
                  storagePath,
                  mimeType: originalContentType,
                },
              });
              return originalContentType;
            }),
          ),
        );
      }

      if (input.skipContentEntitySave) {
        return {
          entity: {
            id: input.id,
            contentEntityId: input.id,
            type: "image",
            description: "",
            created_at: Date.now(),
            updated_at: Date.now(),
            isNew: false,
            isUpdate: false,
          },
        } satisfies UploadImageOutput;
      }

      const description =
        (yield* this.describeUploadedImage({
          storagePath,
          mimeType: originalContentType,
          bytesBase64: input.bytesBase64,
        })) ?? fallbackDescription(input);

      const imageEntity: SaveContentInput["data"] = {
        id: input.id,
        user_id: userId,
        type: "image",
        description,
        original_url: input.originalUrl,
        is_reference: input.isReference,
        source_url: input.sourceUrl,
        source_title: input.sourceTitle,
        asset_id: input.id,
        storage_path: storagePath,
        mime_type: contentType,
      };
      // Check the owner and type before calling the save workflow.
      const existingEntity = yield* Effect.tryPromise({
        try: () => this.deps.images.getContentEntity(input.id),
        catch: (error) => error,
      });
      if (
        existingEntity &&
        (existingEntity.user_id !== userId || existingEntity.type !== "image")
      ) {
        return yield* Effect.fail(
          new Error(`Content entity ${input.id} cannot be saved`),
        );
      }

      const savedEntity = yield* Effect.tryPromise({
        try: () =>
          params.saveContentEntity({ data: imageEntity }).then(({ entity }) => {
            if (!entity.id) {
              throw new Error("Failed to save content entity: missing ID");
            }
            return entity as UploadImageOutput["entity"];
          }),
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            services.logger.error(
              "[uploadImage] saveContentEntity failed; applying direct persistence fallback",
              { userId, imageId: input.id, error },
            );
            return null;
          }),
        ),
      );

      if (!savedEntity) {
        yield* this.saveDirectly({
          id: input.id,
          userId,
          metadata: {
            description,
            original_url: input.originalUrl,
            is_reference: input.isReference,
            source_url: input.sourceUrl,
            source_title: input.sourceTitle,
            asset_id: input.id,
            storage_path: storagePath,
            mime_type: contentType,
          },
        });
        yield* Effect.tryPromise({
          try: () => params.syncSearchContentUserIds(input.id),
          catch: (error) => error,
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() =>
              services.backendSentry.captureException(error, {
                context: "upload-image:direct-fallback-qdrant-sync",
                extras: {
                  userId,
                  contentId: input.id,
                },
              }),
            ),
          ),
        );
      }

      return {
        entity: savedEntity ?? {
          id: input.id,
          type: "image",
          user_id: userId,
          description,
          original_url: input.originalUrl || undefined,
          is_reference: input.isReference,
          source_url: input.sourceUrl,
          source_title: input.sourceTitle,
          asset_id: input.id,
          storage_path: storagePath,
          mime_type: contentType,
          created_at: Date.now(),
          updated_at: Date.now(),
          contentEntityId: input.id,
          isNew: true,
          isUpdate: false,
        },
      } satisfies UploadImageOutput;
    }).pipe(Effect.uninterruptible);
  }
}
