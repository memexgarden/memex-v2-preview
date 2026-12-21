import type {
    SaveContentInput,
    SaveContentOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    ContentEntity,
    SelectorEntity,
    TextChunkSelectorEntity,
    TranscriptSegmentSelectorEntity,
} from '@app/common/features/page-interactions/types'
import { isVideoTranscriptSelectorEntity } from '@app/common/features/page-interactions/types'
import {
    type DeterministicSelectorIdentityInput,
    isUuidString,
    mapSelectorLibraryIdDeterministic,
    mapSharedSegmentContentIdDeterministic,
} from '@app/common/features/page-interactions/id-policy'
import type { CommonJson } from '@app/common/storage/database-client-types'
import type { FunctionHandlerDeps } from '../../../functions/types'

type SavedContentEntity = ContentEntity & {
    contentEntityId: string
    isNew: boolean
    isUpdate: boolean
}

const toCommonJson = (value: unknown): CommonJson => value as CommonJson

async function getUserLibraryEntryIdForContentId(params: {
    deps: FunctionHandlerDeps
    userId: string
    contentEntityId: string
}): Promise<string | undefined> {
    if (!isUuidString(params.contentEntityId)) {
        return undefined
    }

    return (
        await params.deps.storage.pageInteractions.findUserLibraryEntry({
            userId: params.userId,
            contentEntityId: params.contentEntityId,
        })
    )?.id
}

type DeterministicSharedSegmentSelector =
    | TranscriptSegmentSelectorEntity
    | TextChunkSelectorEntity

function isDeterministicSharedSegmentSelector(
    value: Partial<ContentEntity>,
): value is DeterministicSharedSegmentSelector {
    const selector = value as Partial<SelectorEntity>
    const hasCommonFields =
        selector.type === 'selector' &&
        typeof selector.external_id === 'string' &&
        selector.external_id.trim().length > 0

    if (!hasCommonFields) {
        return false
    }

    if (isVideoTranscriptSelectorEntity(selector)) {
        return (
            Number.isInteger(selector.index) &&
            (selector.index as number) >= 0 &&
            typeof selector.start_time === 'number' &&
            Number.isFinite(selector.start_time) &&
            typeof selector.text === 'string' &&
            selector.text.trim().length > 0
        )
    }

    if (selector.selector_type === 'text_chunk') {
        return (
            Number.isInteger(selector.position) &&
            (selector.position as number) >= 0 &&
            typeof selector.quote === 'string' &&
            selector.quote.trim().length > 0
        )
    }

    return false
}

function toSharedSegmentIdInput(
    selector: DeterministicSharedSegmentSelector,
): DeterministicSelectorIdentityInput {
    const externalId = selector.external_id?.trim()
    if (!externalId) {
        throw new Error(
            'Selector external_id is required for deterministic IDs',
        )
    }

    if (selector.selector_type === 'text_chunk') {
        return {
            externalId,
            fieldKey: 'pageChunk',
            index: selector.index ?? selector.position,
            text: selector.quote,
        }
    }

    return {
        externalId,
        fieldKey: 'transcriptSegment',
        index: selector.index as number,
        text: selector.text,
    }
}

function toContentMetadata(
    entity: Partial<ContentEntity>,
): Record<string, unknown> {
    const metadata = { ...(entity as Record<string, unknown>) }
    delete metadata.id
    delete metadata.type
    delete metadata.external_id
    delete metadata.user_id
    delete metadata.created_at
    delete metadata.updated_at
    delete metadata.tag_ids
    delete metadata.reference_content_ids
    delete metadata.contentEntityId
    delete metadata.target_id
    delete metadata.full_text

    return Object.fromEntries(
        Object.entries(metadata).filter(([, value]) => value !== undefined),
    )
}

function isGloballySharedUserSelector(
    entity: Partial<SelectorEntity>,
): boolean {
    return (
        entity.type === 'selector' &&
        (entity.selector_type === 'text_selector' ||
            entity.selector_type === 'media_range')
    )
}

export async function saveSelectorContentEntity(
    payload: SaveContentInput,
    deps: FunctionHandlerDeps,
): Promise<SaveContentOutput> {
    const { storage, userId } = deps
    const { saveBilling } = deps.pageInteractionsRuntimeWorkflow
    const entityData = payload.data as SelectorEntity
    const canRunWithoutUser =
        !userId &&
        payload.skipUserLibrary === true &&
        payload.skipBilling === true

    if (!userId && !canRunWithoutUser) {
        throw new Error('Authentication required')
    }

    const authUserId = userId ?? ''
    if (payload.data.id != null && !isUuidString(payload.data.id)) {
        throw new Error('Content entity ID must be a valid UUID')
    }

    const baseSaveUsageMicros =
        saveBilling.getBaseSaveUsageListPriceMicros('selector')
    if (
        !payload.skipUserLibrary &&
        !payload.skipBilling &&
        baseSaveUsageMicros > 0
    ) {
        await saveBilling.assertCanStartSaveStep(
            authUserId,
            baseSaveUsageMicros,
        )
    }

    let contentEntityId: string
    let deterministicSharedSelectorLibraryId: string | undefined

    if (isDeterministicSharedSegmentSelector(entityData)) {
        contentEntityId = await mapSharedSegmentContentIdDeterministic(
            toSharedSegmentIdInput(entityData),
        )
        deterministicSharedSelectorLibraryId =
            await mapSelectorLibraryIdDeterministic({
                userId: authUserId,
                sharedContentId: contentEntityId,
            })

        if (payload.data.id && payload.data.id !== contentEntityId) {
            throw new Error(
                `Selector content ID mismatch. Expected deterministic ID "${contentEntityId}" but received "${payload.data.id}"`,
            )
        }

        await storage.pageInteractions.upsertContentEntity({
            row: {
                id: contentEntityId,
                type: 'selector',
                external_id: entityData.external_id,
                user_id: authUserId,
                metadata: toCommonJson(toContentMetadata(entityData)),
            },
            ignoreDuplicates: true,
        })
    } else {
        const saveResult = await storage.pageInteractions.saveContentEntity({
            data: entityData,
            userId: userId ?? undefined,
        })
        contentEntityId = saveResult.contentEntityId
    }

    let isNewLibraryEntry = false

    if (!payload.skipUserLibrary) {
        const { isNew, libraryId } =
            await storage.pageInteractions.saveUserLibraryEntry({
                userId: authUserId,
                contentEntityId,
                userLibraryId:
                    deterministicSharedSelectorLibraryId ??
                    (isGloballySharedUserSelector(entityData)
                        ? undefined
                        : contentEntityId),
            })
        isNewLibraryEntry = isNew

        if (payload.sourceContentId) {
            const resolvedSourceLibraryId =
                await getUserLibraryEntryIdForContentId({
                    deps,
                    userId: authUserId,
                    contentEntityId: payload.sourceContentId,
                })
            if (!resolvedSourceLibraryId) {
                throw new Error(
                    `Source content entry not found for id: ${payload.sourceContentId}`,
                )
            }

            await storage.pageInteractions.saveUserLibraryReference({
                userId: authUserId,
                sourceLibraryId: resolvedSourceLibraryId,
                targetLibraryId: libraryId,
            })
        }

        if (typeof entityData.target_id === 'string') {
            const resolvedTargetLibraryId =
                await getUserLibraryEntryIdForContentId({
                    deps,
                    userId: authUserId,
                    contentEntityId: entityData.target_id,
                })
            if (!resolvedTargetLibraryId) {
                throw new Error(
                    `Selector target library entry not found for id: ${entityData.target_id}`,
                )
            }

            await storage.pageInteractions.saveUserLibraryReference({
                userId: authUserId,
                sourceLibraryId: libraryId,
                targetLibraryId: resolvedTargetLibraryId,
            })
        }
    }

    const entity = {
        ...entityData,
        id: contentEntityId,
        contentEntityId,
        isNew: isNewLibraryEntry,
        isUpdate: !isNewLibraryEntry,
    } as SavedContentEntity

    if (isNewLibraryEntry && !payload.skipBilling && baseSaveUsageMicros > 0) {
        await saveBilling.chargeUsageBalance({
            userId: authUserId,
            usageMicros: baseSaveUsageMicros,
            action: 'save_content_selector',
            details: {
                contentEntityId,
                contentType: 'selector',
            },
        })
    }

    return { entity, entities: [entity], isNew: isNewLibraryEntry }
}
