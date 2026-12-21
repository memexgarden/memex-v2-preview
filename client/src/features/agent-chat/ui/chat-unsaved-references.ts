import { Effect } from 'effect'
import type { JSONContent } from '@tiptap/core'
import { extractReferencesFromTiptapJSON } from '@app/common/features/annotations/util/construct-annotation-storage-object'
import type { SaveContentUnsavedReference } from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    ContentEntity,
    PageEntity,
} from '@app/common/features/page-interactions/types'
import { cleanObject } from '@app/common/utils/clean-object'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { resolveCurrentContentEntityWithFallback } from '../utils/current-page-reference'
import { getEntityLookupIds } from '../utils/reference-counters'
import { getRuntimeReferenceIdForEntity } from './chat-message-helpers'

export interface PendingReferencePersistence extends SaveContentUnsavedReference {
    entity: ContentEntity
}

export interface CollectUnsavedReferencesParams {
    editorContentJson: JSONContent
    options?: { includeCurrentPage?: boolean }
    globalLogic: ExtUIContextType['globalLogic']
    liveGlobalState: ExtUIContextType['globalState']
    services: ExtUIContextType['services']
    signal: AbortSignal
    resolveContentEntityByAnyId: (
        id: ContentEntity['id'],
    ) => ContentEntity | undefined
}

export function collectUnsavedReferencesForEditorContentEffect(
    params: CollectUnsavedReferencesParams,
): Effect.Effect<PendingReferencePersistence[], unknown> {
    return Effect.gen(function* () {
        const {
            editorContentJson,
            options,
            globalLogic,
            liveGlobalState,
            services,
            signal,
            resolveContentEntityByAnyId,
        } = params
        const { referenceContentIds } = extractReferencesFromTiptapJSON({
            content: editorContentJson.content ?? [],
        })
        const currentContentEntity =
            resolveCurrentContentEntityWithFallback(
                globalLogic.state as {
                    currentContentEntity?: unknown
                    contentEntities: Record<string, ContentEntity>
                },
            ) ??
            resolveCurrentContentEntityWithFallback(
                liveGlobalState as {
                    currentContentEntity?: unknown
                    contentEntities: Record<string, ContentEntity>
                },
            )
        // In the reader the host DOM is the Memex app. Ask the scoped
        // document for the unsaved reference, never scrape the host.
        const externalPage = globalLogic.getExternalCurrentPage()
        let currentWebHtml: string | undefined
        if (
            currentContentEntity?.type === 'web' &&
            currentContentEntity.unsaved === true
        ) {
            const pageId = currentContentEntity.id
            const part = globalLogic.getReaderDocumentPagePart(pageId)
            if (externalPage) {
                currentWebHtml =
                    externalPage.getLatestPageContent()?.cleanedHtml
            } else if (part) {
                const content = yield* Effect.tryPromise({
                    try: () => part.extractPageContent(),
                    catch: (error) => error,
                })
                if (signal.aborted) return []
                if (part !== globalLogic.getReaderDocumentPagePart(pageId)) {
                    return yield* Effect.fail(
                        new Error(
                            'The reader document changed while preparing the reference',
                        ),
                    )
                }
                currentWebHtml = content.html
            } else if (services.runtimeConfig.isWebApp) {
                currentWebHtml = currentContentEntity.html
            } else {
                currentWebHtml =
                    services.contentExtraction.getCurrentPageContent()
                        ?.cleanedHtml
            }
        }
        return yield* Effect.try({
            try: () => {
                const resultsById = new Map<
                    string,
                    PendingReferencePersistence
                >()
                const processingReferenceIds = new Set<string>()

                const resolveUnsavedReferenceEntity = (
                    referenceId: string,
                ):
                    | {
                          entity: ContentEntity
                          isCurrentUnsavedReference: boolean
                      }
                    | undefined => {
                    const currentEntityMatchesReference =
                        currentContentEntity != null &&
                        getEntityLookupIds(
                            currentContentEntity as ContentEntity,
                        ).includes(referenceId)
                    const entity =
                        resolveContentEntityByAnyId(referenceId) ??
                        (currentEntityMatchesReference
                            ? (currentContentEntity as ContentEntity)
                            : undefined)
                    if (!entity) {
                        return undefined
                    }

                    const isCurrentUnsavedReference =
                        currentEntityMatchesReference &&
                        currentContentEntity.unsaved === true

                    const isUnsaved =
                        (entity as ContentEntity & { unsaved?: boolean })
                            .unsaved === true || isCurrentUnsavedReference
                    if (!isUnsaved) {
                        return undefined
                    }

                    return {
                        entity,
                        isCurrentUnsavedReference,
                    }
                }

                const buildUnsavedReferencePayload = (payloadParams: {
                    referenceId: string
                    entity: ContentEntity
                    isCurrentUnsavedReference: boolean
                    isCurrentPage?: boolean
                }): PendingReferencePersistence => {
                    const baseEntity =
                        payloadParams.isCurrentUnsavedReference &&
                        currentContentEntity != null
                            ? currentContentEntity
                            : payloadParams.entity
                    const payloadEntity = {
                        ...baseEntity,
                        id: payloadParams.referenceId,
                    }

                    if (payloadEntity.type === 'web') {
                        const pageEntity = payloadEntity as PageEntity
                        const cleanedHtml =
                            payloadParams.isCurrentUnsavedReference
                                ? currentWebHtml
                                : pageEntity.html

                        if (
                            !cleanedHtml?.trim() &&
                            !payloadParams.isCurrentUnsavedReference
                        ) {
                            throw new Error(
                                `Missing cleaned HTML for unsaved web reference "${payloadParams.referenceId}"`,
                            )
                        }

                        const hasCleanedHtml = Boolean(cleanedHtml?.trim())
                        if (hasCleanedHtml) {
                            pageEntity.html = cleanedHtml
                        }

                        return {
                            clientReferenceId: payloadParams.referenceId,
                            ...(payloadParams.isCurrentPage
                                ? { isCurrentPage: true }
                                : {}),
                            entity: cleanObject(payloadEntity) as ContentEntity,
                        }
                    }

                    return {
                        clientReferenceId: payloadParams.referenceId,
                        ...(payloadParams.isCurrentPage
                            ? { isCurrentPage: true }
                            : {}),
                        entity: cleanObject(payloadEntity) as ContentEntity,
                    }
                }

                const appendUnsavedReference = (referenceId: string): void => {
                    if (
                        resultsById.has(referenceId) ||
                        processingReferenceIds.has(referenceId)
                    ) {
                        return
                    }

                    const resolved = resolveUnsavedReferenceEntity(referenceId)
                    if (!resolved) {
                        return
                    }

                    processingReferenceIds.add(referenceId)
                    try {
                        if (
                            resolved.entity.type === 'selector' &&
                            typeof resolved.entity.target_id === 'string'
                        ) {
                            appendUnsavedReference(resolved.entity.target_id)
                        }

                        resultsById.set(
                            referenceId,
                            buildUnsavedReferencePayload({
                                referenceId,
                                entity: resolved.entity,
                                isCurrentUnsavedReference:
                                    resolved.isCurrentUnsavedReference,
                                isCurrentPage:
                                    resolved.isCurrentUnsavedReference,
                            }),
                        )
                    } finally {
                        processingReferenceIds.delete(referenceId)
                    }
                }

                for (const referenceId of new Set(referenceContentIds)) {
                    appendUnsavedReference(referenceId)
                }

                if (
                    options?.includeCurrentPage &&
                    currentContentEntity?.unsaved === true
                ) {
                    const currentReferenceId = getRuntimeReferenceIdForEntity(
                        currentContentEntity as ContentEntity,
                    )
                    if (
                        currentReferenceId &&
                        !resultsById.has(currentReferenceId)
                    ) {
                        resultsById.set(
                            currentReferenceId,
                            buildUnsavedReferencePayload({
                                referenceId: currentReferenceId,
                                entity: currentContentEntity as ContentEntity,
                                isCurrentUnsavedReference: true,
                                isCurrentPage: true,
                            }),
                        )
                    }
                }

                return Array.from(resultsById.values())
            },
            catch: (error) => error,
        })
    })
}

export interface PreparedAgentReferenceContext {
    editorContentJson: JSONContent
    additionalSelectedContentIds: ContentEntity['id'][]
    unsavedReferences: PendingReferencePersistence[]
}

export interface PrepareAgentReferenceContextParams extends Omit<
    CollectUnsavedReferencesParams,
    'options'
> {
    getCurrentPageContentId: () => ContentEntity['id'] | undefined
}

export function prepareAgentReferenceContextEffect(
    params: PrepareAgentReferenceContextParams,
): Effect.Effect<PreparedAgentReferenceContext, unknown> {
    return Effect.gen(function* () {
        const unsavedReferences =
            yield* collectUnsavedReferencesForEditorContentEffect({
                editorContentJson: params.editorContentJson,
                options: { includeCurrentPage: true },
                globalLogic: params.globalLogic,
                liveGlobalState: params.liveGlobalState,
                services: params.services,
                signal: params.signal,
                resolveContentEntityByAnyId: params.resolveContentEntityByAnyId,
            })
        if (params.signal.aborted) {
            return yield* Effect.interrupt
        }
        const currentPageId = params.getCurrentPageContentId()

        return {
            editorContentJson: params.editorContentJson,
            additionalSelectedContentIds:
                currentPageId &&
                !unsavedReferences.some((reference) => reference.isCurrentPage)
                    ? [currentPageId]
                    : [],
            unsavedReferences,
        }
    })
}
