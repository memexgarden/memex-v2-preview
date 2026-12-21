import type { ImageContentEntity } from '@app/common/features/page-interactions/types'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { sniffRasterImageMimeType } from '~/features/core/utils/raster-image/types'
import {
    createDeferredEnrichContentResult,
    type EnrichContentResult,
} from '../../../functions/utils/deferred-enrichment'

type EnrichImageContentInput = {
    entity_id?: string
    waitForEnrichment?: boolean
}

function toImageMetadata(metadata: unknown): Partial<ImageContentEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Partial<ImageContentEntity>
}

async function uploadDeferredImageAsset(params: {
    deps: FunctionHandlerDeps
    entityId: string
    sourceUrl: string
}): Promise<void> {
    const asset = await params.deps.services.images.fetchRemoteImageAsset(
        params.sourceUrl,
    )
    if (!sniffRasterImageMimeType(asset.bytes)) {
        throw new Error('Deferred image asset is not a raster image')
    }
    await params.deps.storage.images.uploadImageAsset({
        storagePath: `images/content-images/${params.entityId}`,
        bytes: asset.bytes,
        contentType: asset.contentType,
    })
}

function buildOutput(params: {
    rowId: string
    metadata: Partial<ImageContentEntity>
    updated: boolean
    message?: string
    includeEntity?: boolean
}): EnrichContentOutput {
    return {
        success: true,
        updated: params.updated,
        message: params.message,
        ...(params.includeEntity
            ? {
                  entity: {
                      ...params.metadata,
                      id: params.rowId,
                      type: 'image',
                  } as ImageContentEntity,
              }
            : {}),
    }
}

export async function enrichImageContent(
    payload: EnrichImageContentInput & { waitForEnrichment: true },
    deps: FunctionHandlerDeps,
): Promise<EnrichContentResult>
export async function enrichImageContent(
    payload: EnrichImageContentInput,
    deps: FunctionHandlerDeps,
): Promise<EnrichContentOutput>
export async function enrichImageContent(
    payload: EnrichImageContentInput,
    deps: FunctionHandlerDeps,
): Promise<EnrichContentResult> {
    const entityId = payload.entity_id?.trim()
    if (!entityId) {
        return {
            success: true,
            updated: false,
            message: 'No-op: missing entity_id',
        }
    }

    const row = await deps.storage.images.getContentEntity(entityId)

    if (!row || row.type !== 'image') {
        return {
            success: true,
            updated: false,
            message: 'No-op: image entity not found',
        }
    }

    const metadata = toImageMetadata(row.metadata)
    const sourceUrl = metadata.original_url?.trim()
    const uploadedStoragePath = row.user_id
        ? `images/${row.user_id}/${row.id}`
        : null
    if (!sourceUrl && !uploadedStoragePath) {
        return buildOutput({
            rowId: row.id,
            metadata,
            updated: false,
            message: 'No-op: image already enriched',
        })
    }

    const nextDescription = !sourceUrl
        ? await deps.imageAnalysisWorkflow.analyzeTransformedStorageImage({
              path: uploadedStoragePath ?? '',
          })
        : metadata.description?.trim().length
          ? metadata.description
          : await deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing({
                sourceUrl,
            })

    const nextMetadata: Partial<ImageContentEntity> = {
        ...metadata,
        ...(nextDescription ? { description: nextDescription } : {}),
    }
    const requiredOutput = buildOutput({
        rowId: row.id,
        metadata: nextMetadata,
        updated: nextDescription !== metadata.description,
        message:
            nextDescription == null
                ? 'No-op: image enrichment unavailable'
                : undefined,
        includeEntity: payload.waitForEnrichment,
    })

    const requiredPromise = (async (): Promise<EnrichContentOutput> => {
        await deps.storage.pageInteractions.patchContentEntityMetadata({
            contentEntityId: row.id,
            patch: nextDescription ? { description: nextDescription } : {},
        })

        return requiredOutput
    })()

    const backgroundPromise = sourceUrl
        ? (async (): Promise<EnrichContentOutput> => {
              await Promise.all([
                  requiredPromise,
                  uploadDeferredImageAsset({
                      deps,
                      entityId: row.id,
                      sourceUrl,
                  }),
              ])

              return requiredOutput
          })()
        : requiredPromise

    if (!payload.waitForEnrichment) {
        return backgroundPromise
    }

    return createDeferredEnrichContentResult({
        requiredResult: requiredPromise,
        backgroundResult: backgroundPromise,
    })
}

export const enrichImageContentOptions: FunctionHandlerOptions = {
    requiresAuth: false,
}
