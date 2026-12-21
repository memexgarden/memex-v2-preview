import type { UploadImageOutput } from '@app/common/features/images/functions/types'
import type { BackgroundModuleRemoteInterface } from '@/background-worker/common'
import type { ImageRenderProfileId } from '@app/common/utils/image-url'

export type ImageSupportEvent =
    | {
          type: 'entityCreated'
          entity: UploadImageOutput['entity']
      }
    | {
          type: 'imageUploadProgress'
          progressEventId: string
          progress: number
      }
    | {
          type: 'imageUploadProcessing'
          progressEventId: string
      }
    | {
          type: 'referenceImageUploadFailed'
          imageId: string
          willRetry: boolean
      }

export interface UploadImageParams {
    id: string
    bytes: ArrayBuffer | string
    mimeType: string
    expectedUserId?: string
    fileName?: string
    skipContentEntitySave?: boolean
    description?: string
    originalUrl?: string
    isReference?: boolean
    sourceUrl?: string
    sourceTitle?: string
    progressEventId?: string
}

export type RecoverableImageUploadParams = UploadImageParams & {
    skipContentEntitySave: true
    recoverable: true
}

export interface ReferenceImageUpload {
    staged: boolean
}

export interface UploadImageResult {
    success: boolean
    entity: UploadImageOutput['entity']
}

export interface ResolveImageDownloadUrlParams {
    storageUrl: string
}

export interface ResolveImageDownloadUrlResult {
    downloadUrl: string
}

export interface FetchImageParams {
    url: string
    profile?: ImageRenderProfileId
    maxAgeMs?: number
    bypassRecentFailure?: boolean
}

export interface FetchImageResult {
    bytesBase64: string
    mimeType: string
}

export interface ImageSupportBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<ImageSupportEvent> {
    uploadImage(
        params: RecoverableImageUploadParams,
    ): Promise<ReferenceImageUpload>
    uploadImage(params: UploadImageParams): Promise<UploadImageResult>
    fetchImage(params: FetchImageParams): Promise<FetchImageResult>
    invalidateImage(url: string): Promise<void>
}

export interface ImageSupportBackgroundState {}
