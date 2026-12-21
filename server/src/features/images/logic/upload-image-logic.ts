import { Logic } from '@app/common/features/core/logic/logic'
import type {
    UploadImageInput,
    UploadImageOutput,
} from '@app/common/features/images/functions/types'
import type { SaveContentInput } from '@app/common/features/page-interactions/cloud-functions/types'
import { ObjectStorageError } from '@app/common/features/object-storage/service'
import type { FunctionHandlerDeps } from '../../../functions/types'
import type { BackendServicesModules } from '../../../services/types'
import { sniffRasterImageMimeType } from '~/features/core/utils/raster-image/types'
import type { ImagesStorageInterface } from '../storage'
import {
    ImageAnalysisPlugin,
    type ImageAnalysisDeps,
} from './image-analysis-plugin'
import {
    MAX_IMAGE_DIMENSION,
    UPLOAD_IMAGE_MIME_TYPE,
    UPLOAD_IMAGE_QUALITY_PERCENT,
} from '@app/common/features/image-compression/config'

function normalizeImageMimeType(
    candidate: string | null | undefined,
): string | null {
    if (!candidate) {
        return null
    }

    const normalized = candidate.split(';')[0].trim().toLowerCase()
    if (normalized === 'image/jpg') {
        return 'image/jpeg'
    }
    if (
        normalized === 'image/jpeg' ||
        normalized === 'image/png' ||
        normalized === 'image/webp' ||
        normalized === 'image/gif'
    ) {
        return normalized
    }

    return null
}

function fallbackDescription(input: UploadImageInput): string {
    const explicitDescription = input.description?.trim()
    if (explicitDescription && explicitDescription.length > 0) {
        return explicitDescription
    }

    const sourceTitle = input.sourceTitle?.trim()
    if (sourceTitle && sourceTitle.length > 0) {
        return sourceTitle
    }
    return 'Uploaded image'
}

function isTransformedImageFetchError(error: unknown): boolean {
    return (
        error instanceof ObjectStorageError ||
        (error instanceof Error &&
            error.message.startsWith(
                'Failed to fetch transformed storage image',
            ))
    )
}

function isUserProvisioningDelayError(error: unknown): boolean {
    const message =
        error instanceof Error
            ? error.message
            : typeof error === 'object' && error != null && 'message' in error
              ? String(error.message)
              : String(error)

    return (
        message.includes('content_entities_user_id_fkey') ||
        message.includes('user_content_entities_user_id_fkey') ||
        message.includes('user_profiles_id_fkey')
    )
}

type UploadImageDeps = {
    images: ImagesStorageInterface
    services: ImageAnalysisDeps['services'] &
        Pick<BackendServicesModules, 'backendSentry' | 'logger'>
}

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
        })
    }

    private async normalizeUploadedImage(storagePath: string): Promise<void> {
        const sourceUrl = this.deps.images.getTransformedImageUrl(storagePath, {
            width: MAX_IMAGE_DIMENSION,
            height: MAX_IMAGE_DIMENSION,
            resize: 'contain',
            quality: UPLOAD_IMAGE_QUALITY_PERCENT,
        })
        const transformed =
            await this.deps.services.images.tryFetchTransformedImageAsset({
                sourceUrl,
                timeoutMs: 15_000,
            })
        if (!transformed.ok) {
            throw new Error(
                `Cloud image compression failed: ${transformed.status}`,
            )
        }
        const bytes = Buffer.from(transformed.bytesBase64, 'base64')
        if (
            transformed.mimeType !== UPLOAD_IMAGE_MIME_TYPE ||
            sniffRasterImageMimeType(bytes) !== UPLOAD_IMAGE_MIME_TYPE
        ) {
            throw new Error('Cloud image compression did not return WebP')
        }
        await this.deps.images.uploadImageAsset({
            storagePath,
            bytes,
            contentType: UPLOAD_IMAGE_MIME_TYPE,
        })
    }

    async execute(params: {
        input: UploadImageInput
        userId: string | null
        saveContentEntity: (
            input: SaveContentInput,
        ) => ReturnType<
            FunctionHandlerDeps['sharingRuntimeWorkflow']['saveContentEntity']
        >
        syncSearchContentUserIds: (contentId: string) => Promise<void>
    }): Promise<UploadImageOutput> {
        const { input, userId } = params
        const { services } = this.deps
        if (!userId) {
            throw new Error('User must be authenticated')
        }
        if (!input.id) {
            throw new Error('No image ID provided in input')
        }

        const storagePath = `images/${userId}/${input.id}`

        if (!input.bytesBase64 || input.bytesBase64.length === 0) {
            throw new Error('bytesBase64 is empty or missing')
        }

        const buffer = Buffer.from(input.bytesBase64, 'base64')

        if (buffer.length === 0) {
            throw new Error('Buffer is empty after base64 decoding')
        }

        const originalContentType = normalizeImageMimeType(input.mimeType)
        const detectedType = sniffRasterImageMimeType(buffer)
        if (!originalContentType || originalContentType !== detectedType) {
            throw new Error(
                'Image contents do not match a supported image type',
            )
        }
        let contentType = originalContentType

        await this.deps.images.uploadImageAsset({
            storagePath,
            bytes: buffer,
            contentType,
        })

        if (input.normalizeImage === true) {
            try {
                await this.normalizeUploadedImage(storagePath)
                contentType = UPLOAD_IMAGE_MIME_TYPE
            } catch (error) {
                services.backendSentry.captureException(error, {
                    context: 'upload-image:cloud-compression',
                    extras: {
                        userId,
                        imageId: input.id,
                        storagePath,
                        mimeType: contentType,
                    },
                })
            }
        }

        if (input.skipContentEntitySave) {
            return {
                entity: {
                    id: input.id,
                    contentEntityId: input.id,
                    type: 'image',
                    description: '',
                    created_at: Date.now(),
                    updated_at: Date.now(),
                    isNew: false,
                    isUpdate: false,
                },
            }
        }

        let description = fallbackDescription(input)

        try {
            let analyzedContent: string | undefined

            try {
                analyzedContent =
                    await this.plugins.analysis.analyzeTransformedStorageImage({
                        path: storagePath,
                    })
            } catch (transformedImageError) {
                if (!isTransformedImageFetchError(transformedImageError)) {
                    throw transformedImageError
                }

                const fallbackAnalysis =
                    await this.plugins.analysis.analyzeImage({
                        mimeType: originalContentType,
                        bytesBase64: input.bytesBase64,
                    })
                const fallbackContent = fallbackAnalysis.content.trim()
                analyzedContent =
                    fallbackContent.length > 0 ? fallbackContent : undefined
            }

            if (analyzedContent) {
                description = analyzedContent
            }
        } catch (analysisError) {
            void analysisError
        }

        const imageEntity: SaveContentInput['data'] = {
            id: input.id,
            user_id: userId,
            type: 'image',
            description,
            original_url: input.originalUrl,
            is_reference: input.isReference,
            source_url: input.sourceUrl,
            source_title: input.sourceTitle,
            asset_id: input.id,
            storage_path: storagePath,
            mime_type: contentType,
        }
        // Check the owner and type before calling the save workflow.
        const existingEntity = await this.deps.images.getContentEntity(input.id)
        if (
            existingEntity &&
            (existingEntity.user_id !== userId ||
                existingEntity.type !== 'image')
        ) {
            throw new Error(`Content entity ${input.id} cannot be saved`)
        }

        let savedEntity: UploadImageOutput['entity'] | null = null
        let shouldPersistViaDirectFallback = false

        try {
            const { entity: addResult } = await params.saveContentEntity({
                data: imageEntity,
            })

            if (!addResult.id) {
                throw new Error('Failed to save content entity: missing ID')
            }

            savedEntity = addResult as UploadImageOutput['entity']
        } catch (saveError) {
            shouldPersistViaDirectFallback = true
            this.deps.services.logger.error(
                '[uploadImage] saveContentEntity failed; applying direct persistence fallback',
                { userId, imageId: input.id, error: saveError },
            )
        }

        if (shouldPersistViaDirectFallback) {
            for (let attempt = 0; attempt < 50; attempt += 1) {
                try {
                    await this.deps.images.upsertContentEntity({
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
                    })
                } catch (contentUpsertError) {
                    if (
                        !isUserProvisioningDelayError(contentUpsertError) ||
                        attempt === 49
                    ) {
                        throw contentUpsertError
                    }

                    await new Promise((resolve) => setTimeout(resolve, 200))
                    continue
                }

                try {
                    await this.deps.images.upsertUserContentEntity({
                        id: input.id,
                        userId,
                    })
                    break
                } catch (libraryUpsertError) {
                    if (
                        !isUserProvisioningDelayError(libraryUpsertError) ||
                        attempt === 49
                    ) {
                        throw libraryUpsertError
                    }
                }

                await new Promise((resolve) => setTimeout(resolve, 200))
            }

            try {
                await params.syncSearchContentUserIds(input.id)
            } catch (syncError) {
                services.backendSentry.captureException(syncError, {
                    context: 'upload-image:direct-fallback-qdrant-sync',
                    extras: {
                        userId,
                        contentId: input.id,
                    },
                })
                throw syncError
            }
        }

        return {
            entity: savedEntity ?? {
                id: input.id,
                type: 'image',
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
        }
    }
}
