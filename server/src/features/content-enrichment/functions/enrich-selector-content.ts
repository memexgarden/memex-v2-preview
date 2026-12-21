import { arrayBufferToBase64 } from '@app/common/utils/blob-utils'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type { SelectorEntity } from '@app/common/features/page-interactions/types'
import {
    getGlobalImageAssetPath,
    getPdfImageSelectorStoragePath,
} from '~/utils/image-url'
import type { FunctionHandlerDeps } from '../../../functions/types'

const PDF_IMAGE_SELECTOR_STORAGE_BUCKET = 'pdf-assets'

type EnrichSelectorContentInput = {
    entity_id?: string
    waitForEnrichment?: boolean
}

function toSelectorMetadata(metadata: unknown): Partial<SelectorEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Partial<SelectorEntity>
}

function normalizeMimeType(value: string | null): string {
    return value?.split(';')[0].trim().toLowerCase() || 'image/png'
}

async function resolvePdfImageSelectorStorageLocations(params: {
    deps: FunctionHandlerDeps
    selectorId: string
}): Promise<Array<{ bucket: string; path: string }>> {
    const targetId =
        await params.deps.storage.contentEnrichment.getSelectorPdfTargetId(
            params.selectorId,
        )

    if (!targetId) {
        throw new Error('Image selector is missing PDF target relationship')
    }

    return [
        {
            bucket: 'images',
            path: getGlobalImageAssetPath(params.selectorId),
        },
        {
            bucket: PDF_IMAGE_SELECTOR_STORAGE_BUCKET,
            path: getPdfImageSelectorStoragePath({
                pdfContentEntityId: targetId,
                imageSelectorContentEntityId: params.selectorId,
            }),
        },
    ]
}

async function downloadSelectorImage(params: {
    deps: FunctionHandlerDeps
    selectorId: string
}): Promise<{ bytesBase64: string; mimeType: string }> {
    const storageLocations =
        await resolvePdfImageSelectorStorageLocations(params)
    for (const storageLocation of storageLocations) {
        const asset = await params.deps.storage.contentEnrichment.downloadAsset(
            storageLocation.bucket,
            storageLocation.path,
        )
        if (asset) {
            return {
                bytesBase64: arrayBufferToBase64(asset.bytes),
                mimeType: normalizeMimeType(asset.contentType),
            }
        }
    }

    throw new Error('Image selector storage object download returned empty')
}

function buildOutput(params: {
    rowId: string
    metadata: Partial<SelectorEntity>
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
                      type: 'selector',
                  } as SelectorEntity,
              }
            : {}),
    }
}

export async function enrichSelectorContent(
    payload: EnrichSelectorContentInput,
    deps: FunctionHandlerDeps,
): Promise<EnrichContentOutput> {
    const entityId = payload.entity_id?.trim()
    if (!entityId) {
        return {
            success: true,
            updated: false,
            message: 'No-op: missing entity_id',
        }
    }

    const row = await deps.storage.contentEnrichment.getContentEntity(entityId)

    if (!row || row.type !== 'selector') {
        return {
            success: true,
            updated: false,
            message: 'No-op: selector entity not found',
        }
    }

    const metadata = toSelectorMetadata(row.metadata)
    if (metadata.selector_type !== 'image') {
        return buildOutput({
            rowId: row.id,
            metadata,
            updated: false,
            message: 'No-op: selector indexing bootstrap only',
            includeEntity: payload.waitForEnrichment,
        })
    }

    const existingDescription =
        typeof (metadata as { description?: unknown }).description ===
            'string' &&
        (metadata as { description: string }).description.trim().length > 0
            ? (metadata as { description: string }).description
            : null
    const nextDescription =
        existingDescription ??
        (
            await deps.imageAnalysisWorkflow.analyzeImage(
                await downloadSelectorImage({
                    deps,
                    selectorId: row.id,
                }),
            )
        ).content.trim()

    if (!nextDescription) {
        return buildOutput({
            rowId: row.id,
            metadata,
            updated: false,
            message: 'No-op: image selector enrichment unavailable',
            includeEntity: payload.waitForEnrichment,
        })
    }

    const patch =
        nextDescription === existingDescription
            ? {}
            : {
                  description: nextDescription,
              }

    if (Object.keys(patch).length > 0) {
        await deps.storage.pageInteractions.patchContentEntityMetadata({
            contentEntityId: row.id,
            patch,
        })
    }

    return buildOutput({
        rowId: row.id,
        metadata: {
            ...metadata,
            ...patch,
        },
        updated: Object.keys(patch).length > 0,
        includeEntity: payload.waitForEnrichment,
    })
}
