import { Effect, Result } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import {
  AccountChangedError,
  requireCurrentAccountAccessToken,
} from "@/features/core/utils/require-current-account";
import { isRejectedCloudRequest } from "@/features/core/utils/is-rejected-cloud-request";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type {
  UploadImageInput,
  UploadImageOutput,
} from "@app/common/features/images/types";
import type { SaveContentOutput } from "@app/common/features/page-interactions/handlers/types";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type {
  ImageSupportBackgroundRemoteInterface,
  UploadImageParams,
  RecoverableImageUploadParams,
  ReferenceImageUpload,
  UploadImageResult,
  ImageSupportEvent,
  ImageSupportBackgroundState,
  FetchImageParams,
  FetchImageResult,
} from "./types";
import {
  compressUploadImage,
  createUploadImageFile,
} from "../utils/compress-upload-image";
import { CachedImageFetcher } from "../utils/cached-image-fetcher";
import type { ImageHttpServiceInterface } from "../services/types";

const uploadCall = <A>(run: () => A) =>
  Effect.try({ try: run, catch: (error) => error });

const uploadStep = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export interface Deps extends BackgroundModuleDeps {
  services: BackgroundModuleDeps["services"] & {
    imageHttp: ImageHttpServiceInterface;
  };
}

export class ImageSupportBackgroundLogic extends LogicWithRPC<
  Deps,
  ImageSupportBackgroundState,
  ImageSupportEvent,
  ImageSupportBackgroundRemoteInterface
> {
  remoteInterface: ImageSupportBackgroundRemoteInterface = {
    uploadImage: this.uploadImage,
    fetchImage: this.fetchImage,
    invalidateImage: this.invalidateImage,
    events: this.events,
  };

  private cachedImageFetcher: CachedImageFetcher;

  constructor(deps: Deps) {
    super({ deps, initialState: {} });
    this.cachedImageFetcher = new CachedImageFetcher({
      storage: deps.storage.imageSupport,
      httpService: deps.services.imageHttp,
      getOwnerSignal: () => this.signal,
      reportFailure: (error) =>
        deps.services.errorHandling.captureError(error, {
          context: "fetch-cached-image",
          errorClass: "yellow",
        }),
    });
  }

  private arrayBufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
    const bytes =
      buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    let binary = "";
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  private emitUploadProgress(
    progressEventId: string | undefined,
    progress: number,
  ): void {
    if (!progressEventId) {
      return;
    }

    this.events.emitDetached({
      type: "imageUploadProgress",
      progressEventId,
      progress: Math.max(0, Math.min(1, progress)),
    });
  }

  private emitUploadProcessing(progressEventId: string | undefined): void {
    if (!progressEventId) {
      return;
    }

    this.events.emitDetached({
      type: "imageUploadProcessing",
      progressEventId,
    });
  }

  fetchImage(params: FetchImageParams): Promise<FetchImageResult> {
    return this.withRpcReadSignal((signal) =>
      this.cachedImageFetcher.fetchImageCached(params, signal),
    );
  }

  async invalidateImage(url: string): Promise<void> {
    await this.cachedImageFetcher.invalidateImage(url);
  }

  async uploadImage(
    params: RecoverableImageUploadParams,
  ): Promise<ReferenceImageUpload>;
  async uploadImage(params: UploadImageParams): Promise<UploadImageResult>;
  // An accepted upload has no signal, so it finishes after its caller leaves.
  async uploadImage(
    params: UploadImageParams | RecoverableImageUploadParams,
  ): Promise<UploadImageResult | ReferenceImageUpload> {
    return runBoundaryEffect(this.uploadImageEffect(params));
  }

  private uploadImageEffect(
    params: UploadImageParams | RecoverableImageUploadParams,
  ): Effect.Effect<UploadImageResult | ReferenceImageUpload, unknown> {
    const { services, storage } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const user = yield* uploadStep(() => services.auth.getCurrentUser());
      if (
        params.expectedUserId !== undefined &&
        user?.uid !== params.expectedUserId
      ) {
        return yield* Effect.fail(new AccountChangedError());
      }
      if (!user) {
        return yield* Effect.fail(new Error("User is not authenticated"));
      }

      const originalFile = yield* uploadCall(() =>
        createUploadImageFile({
          bytes: params.bytes,
          mimeType: params.mimeType,
          fileName: params.fileName,
        }),
      );
      const compressed = yield* Effect.result(
        uploadStep(() => compressUploadImage(originalFile)),
      );
      const needsCloudCompression = Result.isFailure(compressed);
      if (needsCloudCompression) {
        services.errorHandling.captureError(compressed.failure, {
          context: `image-support:local-compression:${params.id}`,
          errorClass: "yellow",
        });
      }
      const uploadFile = Result.isSuccess(compressed)
        ? compressed.success
        : originalFile;

      if (params.skipContentEntitySave === true || needsCloudCompression) {
        return yield* this.uploadImageWithLegacyFunction({
          params,
          uploadFile,
          needsCloudCompression,
          userId: user.uid,
        });
      }

      const uploadMimeType = uploadFile.type || params.mimeType;
      const uploadBytes = new Uint8Array(
        yield* uploadStep(() => uploadFile.arrayBuffer()),
      );

      const prepareAuth = yield* this.getUploadAuthOptions(
        params.expectedUserId,
      );
      const upload = yield* uploadStep(() =>
        services.cloudFunctions.callFunction(
          "prepare-image-upload",
          {
            contentEntityId: params.id,
            mimeType: uploadMimeType,
            fileName: uploadFile.name || params.fileName,
          },
          prepareAuth,
        ),
      );

      yield* this.getUploadAuthOptions(params.expectedUserId);
      yield* uploadStep(() =>
        storage.imageSupport.upload({
          signedUploadUrl: upload.signedUploadUrl,
          bytes: uploadBytes,
          mimeType: uploadMimeType,
          fileName: uploadFile.name || params.fileName,
          onProgress: (progress) =>
            this.emitUploadProgress(params.progressEventId, progress),
        }),
      );
      this.emitUploadProcessing(params.progressEventId);

      const description =
        params.description?.trim() ||
        params.fileName?.trim() ||
        "Uploaded image";
      const saveAuth = yield* this.getUploadAuthOptions(params.expectedUserId);
      const result = yield* uploadStep(() =>
        services.cloudFunctions.callFunction(
          "save-content-entity",
          {
            data: {
              id: params.id,
              type: "image",
              description,
              ...(params.isReference
                ? { is_reference: params.isReference }
                : {}),
              ...(params.sourceUrl ? { source_url: params.sourceUrl } : {}),
              ...(params.sourceTitle
                ? { source_title: params.sourceTitle }
                : {}),
              mime_type: uploadMimeType,
            },
          },
          saveAuth,
        ),
      );
      yield* this.getUploadAuthOptions(params.expectedUserId);
      const cachedEntity = yield* uploadCall(() =>
        this.toUploadImageEntity(result),
      );
      this.events.emitDetached({
        type: "entityCreated",
        entity: cachedEntity,
      });

      return { success: true, entity: cachedEntity };
    });
  }

  /** Fails when the account of the upload is no longer the current one. */
  private getUploadAuthOptions(expectedUserId?: string) {
    if (expectedUserId === undefined) return Effect.succeed(undefined);
    return uploadStep(async () => ({
      accessToken: requireCurrentAccountAccessToken(
        await this.deps.services.auth.getCurrentSession({
          userId: expectedUserId,
        }),
      ),
    }));
  }

  private toUploadImageEntity(
    result: SaveContentOutput,
  ): UploadImageOutput["entity"] {
    const entity = result.entity as Omit<
      UploadImageOutput["entity"],
      "contentEntityId" | "isNew" | "isUpdate"
    > & {
      contentEntityId?: string;
    };

    return {
      ...entity,
      id: entity.id,
      contentEntityId: entity.contentEntityId ?? entity.id,
      isNew: result.isNew,
      isUpdate: !result.isNew,
    };
  }

  private uploadImageWithLegacyFunction({
    params,
    uploadFile,
    needsCloudCompression,
    userId,
  }: {
    params: UploadImageParams | RecoverableImageUploadParams;
    uploadFile: File;
    needsCloudCompression: boolean;
    userId: string;
  }): Effect.Effect<UploadImageResult | ReferenceImageUpload, unknown> {
    const { services, storage } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const bytesBase64 = yield* uploadStep(async () =>
        this.arrayBufferToBase64(await uploadFile.arrayBuffer()),
      );

      if (!bytesBase64 || bytesBase64.length === 0) {
        return yield* Effect.fail(new Error("Image bytes are empty"));
      }

      this.emitUploadProcessing(params.progressEventId);
      const payload = {
        id: params.id,
        bytesBase64,
        mimeType: uploadFile.type || params.mimeType,
        fileName: uploadFile.name || params.fileName,
        normalizeImage: needsCloudCompression,
        skipContentEntitySave: params.skipContentEntitySave ?? false,
        description: params.description,
        originalUrl: params.originalUrl ?? "",
        isReference: params.isReference ?? false,
        sourceUrl: params.sourceUrl,
        sourceTitle: params.sourceTitle,
      };
      if (
        "recoverable" in params &&
        params.recoverable &&
        params.skipContentEntitySave
      ) {
        // Commit the exact upload before sending bytes. If this tab closes
        // during the request, the next replay can finish it independently.
        const now = Date.now();
        const queued = yield* Effect.result(
          Effect.flatten(
            uploadCall(() =>
              storage.saveOutbox.enqueueSaveRequest({
                functionName: "upload-image",
                payload: { ...payload, skipContentEntitySave: true },
                publicOrigin: services.runtimeConfig.publicOrigin,
                userId,
                now,
                attemptCount: 0,
                nextRetryAt: now + 5 * 60 * 1000,
              }),
            ),
          ),
        );
        if (Result.isFailure(queued)) {
          // Storage pressure should not prevent the original upload.
          services.errorHandling.captureError(queued.failure, {
            context: "image-support:queue-reference-image",
            errorClass: "yellow",
          });
        }
        const requestId = Result.isSuccess(queued)
          ? queued.success.id
          : undefined;
        // The caller gets its answer now. The upload finishes on its own.
        yield* Effect.forkDetach(
          this.uploadReferenceImage({
            payload,
            userId,
            requestId,
            progressEventId: params.progressEventId,
          }),
          { startImmediately: true },
        );
        return { staged: requestId != null };
      }
      const auth = yield* this.getUploadAuthOptions(params.expectedUserId);
      const result = yield* uploadStep(() =>
        services.cloudFunctions.call<UploadImageOutput>(
          "upload-image",
          payload,
          auth,
        ),
      );
      yield* this.getUploadAuthOptions(params.expectedUserId);
      this.emitUploadProgress(params.progressEventId, 1);
      const cachedEntity = yield* uploadCall(() => ({
        ...result.entity,
        id: result.entity.contentEntityId,
      }));
      if (params.skipContentEntitySave !== true) {
        this.events.emitDetached({
          type: "entityCreated",
          entity: cachedEntity,
        });
      }
      return { success: true, entity: cachedEntity };
    });
  }

  private uploadReferenceImage({
    payload,
    userId,
    requestId,
    progressEventId,
  }: {
    payload: UploadImageInput;
    userId: string;
    requestId?: string;
    progressEventId?: string;
  }): Effect.Effect<void> {
    const { services, storage } = this.deps;
    const deleteQueuedRequest = (throwOnError: boolean) =>
      requestId
        ? Effect.flatten(
            uploadCall(() =>
              storage.saveOutbox.deleteSaveRequest(requestId, throwOnError),
            ),
          )
        : Effect.void;
    return Effect.gen({ self: this }, function* () {
      const session = yield* uploadStep(() =>
        services.auth.getCurrentSession({ userId }),
      );
      if (!session?.accessToken) {
        return yield* Effect.fail(new Error("Image upload session changed"));
      }
      yield* uploadStep(() =>
        services.cloudFunctions.call<UploadImageOutput>(
          "upload-image",
          { ...payload },
          { accessToken: session.accessToken },
        ),
      );
      yield* deleteQueuedRequest(false);
      this.emitUploadProgress(progressEventId, 1);
    }).pipe(
      Effect.catch((error) => {
        const rejected = isRejectedCloudRequest(error);
        const willRetry = requestId != null && !rejected;
        services.errorHandling.captureError(error, {
          context: "image-support:upload-reference-image",
          errorClass: willRetry ? "yellow" : "red",
        });
        this.events.emitDetached({
          type: "referenceImageUploadFailed",
          imageId: payload.id,
          willRetry,
        });
        return rejected ? deleteQueuedRequest(true) : Effect.void;
      }),
      Effect.catch((error) =>
        // The rejected upload stays in the queue.
        Effect.sync(() =>
          services.errorHandling.captureError(error, {
            context: "image-support:delete-rejected-image",
            errorClass: "yellow",
          }),
        ),
      ),
    );
  }
}
