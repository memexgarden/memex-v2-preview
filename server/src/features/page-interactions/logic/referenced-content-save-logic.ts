import type { FunctionHandlerDeps } from '../../../functions/types'
import {
    SAVE_CONTENT_BATCH_CONCURRENCY,
    type ContentEntity,
    type SaveContentInputInternal,
    type SaveContentOutput,
    type SaveContentUnsavedReference,
} from '../utils/save-content-entity-shared'
import { mapSharedContentIdDeterministicSync } from '@app/common/features/page-interactions/id-policy'
import type {
    PrefetchedXPost,
    SaveContentProvider,
} from '@app/common/features/page-interactions/cloud-functions/types'
import {
    areLinkedInPostIdentitiesEqual,
    getLinkedInActivityIdFromValue,
} from '~/utils/linkedin-activity-url'
import { getAnnotationSelectorUnsavedReferences } from '../utils/get-annotation-selector-unsaved-references'
import { getNonSelectorUnsavedReferences } from '../utils/get-non-selector-unsaved-references'
import { remapSaveContentPayloadReferences } from '../utils/remap-save-content-payload-references'
import { isDeterministicSharedSegmentSelector } from '../utils/is-deterministic-shared-segment-selector'
import { mapWithConcurrency } from '../../core/utils/map-with-concurrency'
import { resolveReferenceIdForSave } from '../utils/resolve-reference-id-for-save'
import { resolveSavedReferenceId } from '../utils/resolve-saved-reference-id'

type SaveReferencedContent = (
    payload: SaveContentInputInternal,
) => Promise<SaveContentOutput>

function getLinkedInPostIdentityCandidates(
    value: string | null | undefined,
): string[] {
    const trimmed = value?.trim()
    if (!trimmed) {
        return []
    }

    const withoutPrefix = trimmed.replace(/^linkedIn:/, '')
    const activityId =
        getLinkedInActivityIdFromValue(withoutPrefix) ??
        (/^\d+$/.test(withoutPrefix) ? withoutPrefix : null)
    const candidates = [
        trimmed,
        withoutPrefix,
        activityId
            ? `https://www.linkedin.com/feed/update/urn:li:activity:${activityId}/`
            : null,
    ].filter((candidate): candidate is string => Boolean(candidate?.trim()))

    return [...new Set(candidates)]
}

function includesLinkedInPostIdentity(params: {
    identities: Array<string | null | undefined>
    postUrl: string
}): boolean {
    return params.identities
        .flatMap(getLinkedInPostIdentityCandidates)
        .some((identity) =>
            areLinkedInPostIdentitiesEqual(params.postUrl, identity),
        )
}

function getPrefetchedQuotedPost(
    parent: PrefetchedXPost | undefined,
    quotedTweetExternalId: string,
): PrefetchedXPost | undefined {
    const quotedPost = parent?.includes?.tweets?.find(
        (tweet) => tweet.id === quotedTweetExternalId,
    )
    return quotedPost
        ? { data: quotedPost, includes: parent?.includes }
        : undefined
}

export class ReferencedContentSaveLogic {
    constructor(
        private readonly deps: {
            storage: Pick<FunctionHandlerDeps['storage'], 'pageInteractions'>
        },
    ) {}

    async resolveUnsavedReferencesForSave(params: {
        payload: SaveContentInputInternal
        userId: string
        saveContentEntity: SaveReferencedContent
    }): Promise<{
        payload: SaveContentInputInternal
        savedReferenceEntities: ContentEntity[]
    }> {
        if (!params.payload.unsavedReferences?.length) {
            return {
                payload: params.payload,
                savedReferenceEntities: [],
            }
        }

        const nonSelectorReferences = getNonSelectorUnsavedReferences({
            unsavedReferences: params.payload.unsavedReferences,
        })
        const nonSelectorSaveResult =
            await this.saveNonSelectorUnsavedReferences({
                references: nonSelectorReferences,
                saveContentEntity: params.saveContentEntity,
            })
        const selectorReferenceIdsByClientId =
            await this.saveAnnotationUnsavedReferences({
                userId: params.userId,
                selectorReferences: getAnnotationSelectorUnsavedReferences({
                    unsavedReferences: params.payload.unsavedReferences,
                }),
                savedReferenceIdsByClientId:
                    nonSelectorSaveResult.savedReferenceIdsByClientId,
                saveContentEntity: params.saveContentEntity,
            })

        const savedReferenceIdsByClientId = new Map([
            ...nonSelectorSaveResult.savedReferenceIdsByClientId,
            ...selectorReferenceIdsByClientId,
        ])

        return {
            payload: remapSaveContentPayloadReferences({
                payload: params.payload,
                savedReferenceIdsByClientId,
            }),
            savedReferenceEntities:
                nonSelectorSaveResult.savedReferenceEntities,
        }
    }

    private async saveAnnotationUnsavedReferences(params: {
        userId: string
        selectorReferences: Array<
            SaveContentUnsavedReference & {
                entity: NonNullable<SaveContentUnsavedReference['entity']>
            }
        >
        savedReferenceIdsByClientId?: Map<string, string>
        sourceContentId?: string
        saveContentEntity: SaveReferencedContent
    }): Promise<Map<string, string>> {
        if (params.selectorReferences.length === 0) {
            return new Map()
        }

        const savedReferences = await mapWithConcurrency({
            items: params.selectorReferences,
            concurrency: SAVE_CONTENT_BATCH_CONCURRENCY,
            mapper: async (reference) => {
                const { unsaved: _unsaved, ...referenceEntity } =
                    reference.entity
                const selectorData = isDeterministicSharedSegmentSelector(
                    referenceEntity as Partial<ContentEntity>,
                )
                    ? referenceEntity
                    : {
                          ...referenceEntity,
                          id: reference.clientReferenceId,
                      }
                const resolvedTargetContentId =
                    selectorData.type === 'selector' &&
                    typeof selectorData.target_id === 'string'
                        ? await resolveReferenceIdForSave({
                              deps: this.deps,
                              userId: params.userId,
                              referenceId: selectorData.target_id,
                              savedReferenceIdsByClientId:
                                  params.savedReferenceIdsByClientId,
                          })
                        : undefined
                const remappedSelectorData =
                    selectorData.type === 'selector' &&
                    typeof selectorData.target_id === 'string'
                        ? {
                              ...selectorData,
                              target_id: resolvedTargetContentId,
                          }
                        : selectorData
                const sourceContentId = params.sourceContentId
                    ? await resolveReferenceIdForSave({
                          deps: this.deps,
                          userId: params.userId,
                          referenceId: params.sourceContentId,
                          savedReferenceIdsByClientId:
                              params.savedReferenceIdsByClientId,
                      })
                    : undefined
                const result = await params.saveContentEntity({
                    data: remappedSelectorData,
                    ...(sourceContentId ? { sourceContentId } : {}),
                })

                return [
                    reference.clientReferenceId,
                    resolveSavedReferenceId(
                        result.entity,
                        reference.clientReferenceId,
                    ),
                ] as const
            },
        })

        return new Map(savedReferences)
    }

    private async saveNonSelectorUnsavedReferences(params: {
        references: Array<
            SaveContentUnsavedReference & {
                entity: NonNullable<SaveContentUnsavedReference['entity']>
            }
        >
        saveContentEntity: SaveReferencedContent
    }): Promise<{
        savedReferenceEntities: ContentEntity[]
        savedReferenceIdsByClientId: Map<string, string>
    }> {
        if (params.references.length === 0) {
            return {
                savedReferenceEntities: [],
                savedReferenceIdsByClientId: new Map(),
            }
        }

        const savedReferences = await mapWithConcurrency({
            items: params.references,
            concurrency: SAVE_CONTENT_BATCH_CONCURRENCY,
            mapper: async (reference) => {
                const result = await params.saveContentEntity({
                    data: reference.entity,
                    ...(reference.pdfSource
                        ? { pdfSource: reference.pdfSource }
                        : {}),
                    ...(reference.pdfSourceStorage
                        ? { pdfSourceStorage: reference.pdfSourceStorage }
                        : {}),
                    ...(reference.skipFetchHydration
                        ? { skipFetchHydration: true }
                        : {}),
                })

                return {
                    entities: result.entities,
                    mappings: [
                        reference.clientReferenceId,
                        typeof reference.entity.id === 'string'
                            ? reference.entity.id
                            : undefined,
                    ]
                        .filter((id): id is string => Boolean(id))
                        .map((clientId) => {
                            return [
                                clientId,
                                resolveSavedReferenceId(
                                    result.entity,
                                    clientId,
                                ),
                            ] as const
                        }),
                }
            },
        })

        return {
            savedReferenceEntities: savedReferences.flatMap(
                (reference) => reference.entities,
            ),
            savedReferenceIdsByClientId: new Map(
                savedReferences.flatMap((reference) => reference.mappings),
            ),
        }
    }

    async saveQuotedLinkedInPostViaSaveFlow(params: {
        quotedPostUrl?: string
        parentPostUrl?: string
        parentPostExternalId?: string
        ancestorPostUrls?: string[]
        saveContentEntity: SaveReferencedContent
    }): Promise<SaveContentOutput | null> {
        const quotedPostUrl = params.quotedPostUrl?.trim()
        if (!quotedPostUrl) {
            return null
        }
        const currentPostIdentities = [
            params.parentPostUrl,
            params.parentPostExternalId,
        ]
        if (
            includesLinkedInPostIdentity({
                identities: currentPostIdentities,
                postUrl: quotedPostUrl,
            }) ||
            includesLinkedInPostIdentity({
                identities: params.ancestorPostUrls ?? [],
                postUrl: quotedPostUrl,
            })
        ) {
            return null
        }

        const now = Date.now()
        const linkedInQuoteAncestorUrls = [
            ...(params.ancestorPostUrls ?? []),
            ...currentPostIdentities,
        ].filter((url): url is string => Boolean(url?.trim()))

        const payload = {
            linkedInQuoteAncestorUrls,
            data: {
                type: 'linkedin',
                url: quotedPostUrl,
                text: '',
                created_at: now,
                updated_at: now,
            },
            skipUserLibrary: true,
            skipBilling: true,
            waitForFetch: true,
        } satisfies SaveContentInputInternal

        return params.saveContentEntity(payload)
    }

    /**
     * Starts saving the quoted post and returns its id at once: the id is
     * deterministic, so the quoting post can be stored and processed without
     * waiting for the quoted post (and the posts it quotes) to be fetched.
     */
    saveQuotedTweetViaSaveFlow(params: {
        quotedTweetExternalId?: string
        parentTweetExternalId: string
        saveContentEntity: SaveReferencedContent
        provider?: SaveContentProvider
        parentPrefetchedXPost?: PrefetchedXPost
    }): { contentEntityId: string; saved: Promise<SaveContentOutput> } | null {
        const quotedTweetExternalId = params.quotedTweetExternalId?.trim()
        if (!quotedTweetExternalId) {
            return null
        }
        if (quotedTweetExternalId === params.parentTweetExternalId) {
            return null
        }

        const prefetchedXPost = getPrefetchedQuotedPost(
            params.parentPrefetchedXPost,
            quotedTweetExternalId,
        )
        const now = Date.now()
        const deterministicQuotedTweetId = mapSharedContentIdDeterministicSync({
            type: 'twitter',
            externalId: quotedTweetExternalId,
        })

        const saved = params.saveContentEntity({
            data: {
                id: deterministicQuotedTweetId,
                type: 'twitter',
                external_id: quotedTweetExternalId,
                created_at: now,
                updated_at: now,
            },
            skipUserLibrary: true,
            skipBilling: true,
            waitForFetch: true,
            provider: params.provider,
            ...(prefetchedXPost ? { prefetchedXPost } : {}),
        })
        // Handled here so a failure before the caller awaits `saved` is not an
        // unhandled rejection; awaiting `saved` still throws it.
        saved.catch(() => undefined)

        return { contentEntityId: deterministicQuotedTweetId, saved }
    }
}
