import type { FunctionHandlerDeps } from '../../../functions/types'
import { reportAsyncEnrichmentIssue } from './error-reporting'

type ImageStorageDeps = Pick<FunctionHandlerDeps, 'storage' | 'services'>

export const RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY = 82
export const RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION = 1200

async function optimizeRemoteImageViaRailway(params: {
    deps: ImageStorageDeps
    sourceUrl: string
    storagePath: string
    quality: number
    maxDimension: number
}): Promise<void> {
    const signedUploadUrl =
        await params.deps.storage.contentEnrichment.createSignedImageUploadUrl(
            params.storagePath,
        )

    await params.deps.services.contentEnrichment.optimizeRemoteImage({
        sourceUrl: params.sourceUrl,
        storagePath: params.storagePath,
        signedUploadUrl,
        quality: params.quality,
        maxDimension: params.maxDimension,
    })
}

export async function uploadOriginalRemoteImage(params: {
    deps: ImageStorageDeps
    sourceUrl: string
    storagePath: string
    fetchFailureMessage: string
}): Promise<void> {
    const asset =
        await params.deps.services.contentEnrichment.fetchRemoteImageAsset({
            sourceUrl: params.sourceUrl,
            failureMessage: params.fetchFailureMessage,
        })

    await params.deps.storage.contentEnrichment.uploadImageAsset({
        storagePath: params.storagePath,
        bytes: asset.bytes,
        contentType: asset.contentType,
    })
}

export async function uploadRemoteImageWithRailwayFallback(params: {
    deps: ImageStorageDeps
    sourceUrl: string
    storagePath: string
    contentType: string
    entityId: string
    userId?: string
    optimizeStage: string
    fetchFailureMessage: string
    quality?: number
    maxDimension?: number
    extras?: Record<string, string | number | boolean | null | undefined>
}): Promise<void> {
    try {
        await optimizeRemoteImageViaRailway({
            deps: params.deps,
            sourceUrl: params.sourceUrl,
            storagePath: params.storagePath,
            quality: params.quality ?? RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
            maxDimension:
                params.maxDimension ??
                RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
        })
        return
    } catch (error) {
        reportAsyncEnrichmentIssue({
            backendSentry: params.deps.services.backendSentry,
            error,
            contentType: params.contentType,
            stage: params.optimizeStage,
            entityId: params.entityId,
            userId: params.userId,
            extras: {
                sourceUrl: params.sourceUrl,
                storagePath: params.storagePath,
                ...params.extras,
            },
        })
    }

    await uploadOriginalRemoteImage({
        deps: params.deps,
        sourceUrl: params.sourceUrl,
        storagePath: params.storagePath,
        fetchFailureMessage: params.fetchFailureMessage,
    })
}
