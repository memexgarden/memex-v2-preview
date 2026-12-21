import {
    AccountChangedError,
    requireCurrentAccountAccessToken,
} from '@/features/auth/utils/require-current-account'
import { isRejectedCloudRequest } from '@/features/core/utils/is-rejected-cloud-request'
import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type {
    UploadImageInput,
    UploadImageOutput,
} from '@app/common/features/images/functions/types'
import type { SaveContentOutput } from '@app/common/features/page-interactions/cloud-functions/types'
import type { ImageContentEntity } from '@app/common/features/page-interactions/types'
import type { BackgroundModuleDeps } from '@/background-worker/common'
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
} from './types'
import {
    compressUploadImage,
    createUploadImageFile,
} from '../utils/compress-upload-image'
import { CachedImageFetcher } from './cached-image-fetcher'
import type { ImageHttpServiceInterface } from '../services/types'

export interface Deps extends BackgroundModuleDeps {
    services: BackgroundModuleDeps['services'] & {
        imageHttp: ImageHttpServiceInterface
    }
}

export class ImageSupportBackground extends LogicWithRPC<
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
    }

    private cachedImageFetcher: CachedImageFetcher

    constructor(deps: Deps) {
        super({ deps, initialState: {} })
        this.cachedImageFetcher = new CachedImageFetcher({
            storage: deps.storage.imageSupport,
            httpService: deps.services.imageHttp,
        })
    }

    private arrayBufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
        const bytes =
            buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
        let binary = ''
        const len = bytes.byteLength
        for (let i = 0; i < len; i++) {
            binary += String.fromCharCode(bytes[i])
        }
        return btoa(binary)
    }

    private emitUploadProgress(
        progressEventId: string | undefined,
        progress: number,
    ): void {
        if (!progressEventId) {
            return
        }

        this.events.emitDetached({
            type: 'imageUploadProgress',
            progressEventId,
            progress: Math.max(0, Math.min(1, progress)),
        })
    }

    private emitUploadProcessing(progressEventId: string | undefined): void {
        if (!progressEventId) {
            return
        }

        this.events.emitDetached({
            type: 'imageUploadProcessing',
            progressEventId,
        })
    }

    async fetchImage(params: FetchImageParams): Promise<FetchImageResult> {
        return this.cachedImageFetcher.fetchImageCached(params)
    }

    async invalidateImage(url: string): Promise<void> {
        await this.cachedImageFetcher.invalidateImage(url)
    }

    async uploadImage(
        params: RecoverableImageUploadParams,
    ): Promise<ReferenceImageUpload>
    async uploadImage(params: UploadImageParams): Promise<UploadImageResult>
    async uploadImage(
        params: UploadImageParams | RecoverableImageUploadParams,
    ): Promise<UploadImageResult | ReferenceImageUpload> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (
            params.expectedUserId !== undefined &&
            user?.uid !== params.expectedUserId
        ) {
            throw new AccountChangedError()
        }
        if (!user) {
            throw new Error('User is not authenticated')
        }

        const originalFile = createUploadImageFile({
            bytes: params.bytes,
            mimeType: params.mimeType,
            fileName: params.fileName,
        })
        let uploadFile = originalFile
        let needsCloudCompression = false
        try {
            uploadFile = await compressUploadImage(originalFile)
        } catch (error) {
            needsCloudCompression = true
            this.deps.services.errorHandling.captureError(error, {
                context: `image-support:local-compression:${params.id}`,
                errorClass: 'yellow',
            })
        }

        if (params.skipContentEntitySave === true || needsCloudCompression) {
            return this.uploadImageWithLegacyFunction(
                params,
                uploadFile,
                needsCloudCompression,
                user.uid,
            )
        }

        const uploadMimeType = uploadFile.type || params.mimeType
        const uploadBytes = new Uint8Array(await uploadFile.arrayBuffer())

        const upload = await this.deps.services.cloudFunctions.callFunction(
            'prepare-image-upload',
            {
                contentEntityId: params.id,
                mimeType: uploadMimeType,
                fileName: uploadFile.name || params.fileName,
            },
            await this.getUploadAuthOptions(params.expectedUserId),
        )

        if (params.expectedUserId !== undefined) {
            await this.getUploadAuthOptions(params.expectedUserId)
        }
        await this.deps.storage.imageSupport.upload({
            signedUploadUrl: upload.signedUploadUrl,
            bytes: uploadBytes,
            mimeType: uploadMimeType,
            fileName: uploadFile.name || params.fileName,
            onProgress: (progress) =>
                this.emitUploadProgress(params.progressEventId, progress),
        })
        this.emitUploadProcessing(params.progressEventId)

        const description =
            params.description?.trim() ||
            params.fileName?.trim() ||
            'Uploaded image'
        const result = await this.deps.services.cloudFunctions.callFunction(
            'save-content-entity',
            {
                data: {
                    id: params.id,
                    type: 'image',
                    description,
                    ...(params.isReference
                        ? { is_reference: params.isReference }
                        : {}),
                    ...(params.sourceUrl
                        ? { source_url: params.sourceUrl }
                        : {}),
                    ...(params.sourceTitle
                        ? { source_title: params.sourceTitle }
                        : {}),
                    mime_type: uploadMimeType,
                },
            },
            await this.getUploadAuthOptions(params.expectedUserId),
        )
        if (params.expectedUserId !== undefined) {
            await this.getUploadAuthOptions(params.expectedUserId)
        }
        const cachedEntity = this.toUploadImageEntity(result)
        this.events.emitDetached({
            type: 'entityCreated',
            entity: cachedEntity,
        })

        return { success: true, entity: cachedEntity }
    }

    private async getUploadAuthOptions(expectedUserId?: string) {
        if (expectedUserId === undefined) return undefined
        return {
            accessToken: await requireCurrentAccountAccessToken(
                this.deps.services.auth,
                expectedUserId,
            ),
        }
    }

    private toUploadImageEntity(
        result: SaveContentOutput,
    ): UploadImageOutput['entity'] {
        const entity = result.entity as ImageContentEntity & {
            contentEntityId?: string
        }

        return {
            ...entity,
            id: entity.id,
            contentEntityId: entity.contentEntityId ?? entity.id,
            isNew: result.isNew,
            isUpdate: !result.isNew,
        }
    }

    private async uploadImageWithLegacyFunction(
        params: UploadImageParams | RecoverableImageUploadParams,
        uploadFile: File,
        needsCloudCompression: boolean,
        userId: string,
    ): Promise<UploadImageResult | ReferenceImageUpload> {
        const bytesBase64 = this.arrayBufferToBase64(
            await uploadFile.arrayBuffer(),
        )

        if (!bytesBase64 || bytesBase64.length === 0) {
            throw new Error('Image bytes are empty')
        }

        this.emitUploadProcessing(params.progressEventId)
        const payload = {
            id: params.id,
            bytesBase64,
            mimeType: uploadFile.type || params.mimeType,
            fileName: uploadFile.name || params.fileName,
            normalizeImage: needsCloudCompression,
            skipContentEntitySave: params.skipContentEntitySave ?? false,
            description: params.description,
            originalUrl: params.originalUrl ?? '',
            isReference: params.isReference ?? false,
            sourceUrl: params.sourceUrl,
            sourceTitle: params.sourceTitle,
        }
        const { services, storage } = this.deps
        if (
            'recoverable' in params &&
            params.recoverable &&
            params.skipContentEntitySave
        ) {
            let requestId: string | undefined
            // Commit the exact upload before sending bytes. If this tab closes
            // during the request, the next replay can finish it independently.
            const now = Date.now()
            try {
                const request = await storage.saveOutbox.enqueueSaveRequest({
                    functionName: 'upload-image',
                    payload: { ...payload, skipContentEntitySave: true },
                    publicOrigin: services.runtimeConfig.publicOrigin,
                    userId,
                    now,
                    attemptCount: 0,
                    nextRetryAt: now + 5 * 60 * 1000,
                })
                requestId = request.id
            } catch (error) {
                // Storage pressure should not prevent the original upload.
                services.errorHandling.captureError(error, {
                    context: 'image-support:queue-reference-image',
                    errorClass: 'yellow',
                })
            }
            void this.uploadReferenceImage({
                payload,
                userId,
                requestId,
                progressEventId: params.progressEventId,
            })
            return { staged: requestId != null }
        }
        const result = await services.cloudFunctions.call<UploadImageOutput>(
            'upload-image',
            payload,
            await this.getUploadAuthOptions(params.expectedUserId),
        )
        if (params.expectedUserId !== undefined) {
            await this.getUploadAuthOptions(params.expectedUserId)
        }
        this.emitUploadProgress(params.progressEventId, 1)
        const cachedEntity = {
            ...result.entity,
            id: result.entity.contentEntityId,
        }
        if (params.skipContentEntitySave !== true) {
            this.events.emitDetached({
                type: 'entityCreated',
                entity: cachedEntity,
            })
        }
        return { success: true, entity: cachedEntity }
    }

    private async uploadReferenceImage(params: {
        payload: UploadImageInput
        userId: string
        requestId?: string
        progressEventId?: string
    }): Promise<void> {
        const { services, storage } = this.deps
        const { requestId, payload, userId } = params
        try {
            const session = await services.auth.getCurrentSession({ userId })
            if (!session?.accessToken) {
                throw new Error('Image upload session changed')
            }
            await services.cloudFunctions.call<UploadImageOutput>(
                'upload-image',
                { ...payload },
                { accessToken: session.accessToken },
            )
            if (requestId) await storage.saveOutbox.deleteSaveRequest(requestId)
            this.emitUploadProgress(params.progressEventId, 1)
        } catch (error) {
            const rejected = isRejectedCloudRequest(error)
            const willRetry = requestId != null && !rejected
            services.errorHandling.captureError(error, {
                context: 'image-support:upload-reference-image',
                errorClass: willRetry ? 'yellow' : 'red',
            })
            this.events.emitDetached({
                type: 'referenceImageUploadFailed',
                imageId: payload.id,
                willRetry,
            })
            if (rejected && requestId) {
                await storage.saveOutbox.deleteSaveRequest(requestId)
            }
        }
    }
}
