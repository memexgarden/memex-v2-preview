import type {
    EnrichContentInput,
    EnrichContentOutput,
} from '@app/common/features/cloud-functions/services/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type {
    ContentEnrichmentEnricherInput,
    FunctionHandlerDeps,
} from '../../../functions/types'
import {
    invokeIndexContentAndEnsureSuccess,
    triggerAutoTagContentBestEffort,
    triggerIndexContentBestEffort,
} from '../../../functions/internal-invoke'
import type {
    DeferredEnrichContentResult,
    EnrichContentResult,
} from '../../../functions/utils/deferred-enrichment'
import { createDeferredEnrichContentResult } from '../../../functions/utils/deferred-enrichment'
import { needsRequiredMediaEnrichment } from '../utils/required-media-ready'
import { transcribeMediaUrlCandidatesWithBilling } from '../utils/transcribe-media-url-candidates-with-billing'
import { identifyTranscriptSpeakerIds } from './speaker-identification'
import { reportAsyncEnrichmentIssue } from '../utils/error-reporting'
import {
    enrichVideoMediaSummaries,
    hasMissingVideoMediaSummaries,
} from '../utils/enrich-video-media-summaries'

type EnrichableContentType =
    | 'annotation'
    | 'book'
    | 'chatThread'
    | 'chatgpt'
    | 'claude'
    | 'facebook'
    | 'image'
    | 'instagram'
    | 'instagramProfile'
    | 'linkedin'
    | 'linkedinCompany'
    | 'linkedinProfile'
    | 'pdf'
    | 'reddit'
    | 'rumble'
    | 'rumbleChannel'
    | 'substackPublication'
    | 'selector'
    | 'substack'
    | 'subreddit'
    | 'tiktok'
    | 'transcribedMedia'
    | 'twitter'
    | 'twitterProfile'
    | 'youtubeChannel'
    | 'web'
    | 'youtube'
    | 'youtubeShorts'

const ENRICHABLE_CONTENT_TYPES = new Set<EnrichableContentType>([
    'annotation',
    'book',
    'chatThread',
    'chatgpt',
    'claude',
    'facebook',
    'image',
    'instagram',
    'instagramProfile',
    'linkedin',
    'linkedinCompany',
    'linkedinProfile',
    'pdf',
    'reddit',
    'rumble',
    'rumbleChannel',
    'substackPublication',
    'selector',
    'substack',
    'subreddit',
    'tiktok',
    'transcribedMedia',
    'twitter',
    'twitterProfile',
    'youtubeChannel',
    'web',
    'youtube',
    'youtubeShorts',
])

type EnricherHandler = (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
) => Promise<EnrichContentResult>

const ENRICHMENT_DONE_STATUS = 'enrichment-done'
const CONTENT_ENTITY_VISIBILITY_RETRY_ATTEMPTS = 10

function isDeferredEnrichContentResult(
    result: EnrichContentResult,
): result is DeferredEnrichContentResult {
    return 'requiredResult' in result
}

function normalizeEnrichContentResult(result: EnrichContentResult): {
    requiredResult: Promise<EnrichContentOutput>
    backgroundResult: Promise<EnrichContentOutput>
    hasBackgroundWork: boolean
} {
    if (!isDeferredEnrichContentResult(result)) {
        const resolved = Promise.resolve(result)
        return {
            requiredResult: resolved,
            backgroundResult: resolved,
            hasBackgroundWork: false,
        }
    }

    const requiredResult = Promise.resolve(result.requiredResult)
    const backgroundResult = Promise.resolve(
        result.backgroundResult ?? result.requiredResult,
    )

    return {
        requiredResult,
        backgroundResult,
        hasBackgroundWork:
            result.backgroundResult != null &&
            result.backgroundResult !== result.requiredResult,
    }
}

function getEdgeRuntimeWaitUntil():
    | ((promise: Promise<unknown>) => void)
    | null {
    const globalWithEdgeRuntime = globalThis as typeof globalThis & {
        EdgeRuntime?: {
            waitUntil?: (promise: Promise<unknown>) => void
        }
    }

    if (typeof globalWithEdgeRuntime.EdgeRuntime?.waitUntil === 'function') {
        return globalWithEdgeRuntime.EdgeRuntime.waitUntil.bind(
            globalWithEdgeRuntime.EdgeRuntime,
        )
    }

    return null
}

function scheduleIndexContentInvocation(params: {
    deps: FunctionHandlerDeps
    entityId: string
    contentType: EnrichableContentType
    processingRequestId?: string
}): ReturnType<typeof triggerIndexContentBestEffort> {
    const invocationPromise = triggerIndexContentBestEffort(
        params.deps,
        {
            entity_id: params.entityId,
            type: params.contentType,
            user_id: params.deps.userId ?? undefined,
            processing_request_id: params.processingRequestId,
            wait_for_indexing_fanout: false,
        },
        `enrich-content:${params.contentType}:index-content`,
    )

    const waitUntil = getEdgeRuntimeWaitUntil()
    if (waitUntil) {
        waitUntil(invocationPromise)
    } else {
        void invocationPromise
    }

    return invocationPromise
}

function scheduleAutoTagContentInvocation(params: {
    deps: FunctionHandlerDeps
    entityId: string
    contentType: EnrichableContentType
    processingRequestId?: string
}): void {
    if (params.contentType === 'selector') {
        return
    }

    const invocationPromise = triggerAutoTagContentBestEffort(
        params.deps,
        {
            content_entity_id: params.entityId,
            content_type: params.contentType,
            user_id: params.deps.userId ?? undefined,
            processing_request_id: params.processingRequestId,
        },
        'enrich-content:auto-tag-content',
    )

    const waitUntil = getEdgeRuntimeWaitUntil()
    if (waitUntil) {
        waitUntil(invocationPromise)
        return
    }

    void invocationPromise
}

async function invokeIndexContentFunction(params: {
    deps: FunctionHandlerDeps
    entityId: string
    contentType: EnrichableContentType
    processingRequestId?: string
}): Promise<void> {
    const payload = {
        entity_id: params.entityId,
        type: params.contentType,
        user_id: params.deps.userId ?? undefined,
        processing_request_id: params.processingRequestId,
        wait_for_indexing_fanout: false,
    }

    await invokeIndexContentAndEnsureSuccess(params.deps, payload)
}

function toMetadataObject(metadata: unknown): Record<string, unknown> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Record<string, unknown>
}

async function loadContentEntityForEnrichmentOutput(params: {
    deps: FunctionHandlerDeps
    entityId: string
}): Promise<ContentEntity | null> {
    for (
        let attempt = 0;
        attempt < CONTENT_ENTITY_VISIBILITY_RETRY_ATTEMPTS;
        attempt += 1
    ) {
        const data =
            await params.deps.storage.contentEnrichment.getContentEntity(
                params.entityId,
            )

        if (data?.id && typeof data.type === 'string') {
            return {
                ...toMetadataObject(data.metadata),
                status: data.lifecycle_status ?? undefined,
                id: data.id,
                type: data.type,
            } as ContentEntity & { status?: string }
        }

        await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)))
    }

    return null
}

async function loadWebEnricher(): Promise<EnricherHandler> {
    const module = await import('../functions/enrich-web-content.js')
    return module.enrichWebContent
}

async function loadSelectorEnricher(): Promise<EnricherHandler> {
    const module = await import('../functions/enrich-selector-content.js')
    return module.enrichSelectorContent
}

async function resolveContentType(params: {
    deps: FunctionHandlerDeps
    entityId: string
    type?: string
}): Promise<string | null> {
    const requestedType = params.type?.trim()
    if (requestedType) {
        return requestedType
    }

    return params.deps.storage.contentEnrichment.getContentEntityType(
        params.entityId,
    )
}

async function markContentEntityEnrichmentDoneOnInsertBootstrap(params: {
    deps: FunctionHandlerDeps
    entityId: string
}): Promise<boolean> {
    // Insert-triggered enrichment can race the enclosing transaction commit.
    // Retry until the row is visible, then set the enrichment-done marker
    // before the shared index handoff.
    for (
        let attempt = 0;
        attempt < CONTENT_ENTITY_VISIBILITY_RETRY_ATTEMPTS;
        attempt += 1
    ) {
        const contentEntityExists =
            await params.deps.storage.contentEnrichment.hasContentEntity(
                params.entityId,
            )

        if (!contentEntityExists) {
            await new Promise((resolve) =>
                setTimeout(resolve, 100 * (attempt + 1)),
            )
            continue
        }

        await params.deps.storage.pageInteractions.setContentEntityMetadataStatus(
            {
                contentEntityId: params.entityId,
                status: ENRICHMENT_DONE_STATUS,
            },
        )

        return true
    }

    return false
}

async function waitForContentEntityVisibility(params: {
    deps: FunctionHandlerDeps
    entityId: string
}): Promise<boolean> {
    for (
        let attempt = 0;
        attempt < CONTENT_ENTITY_VISIBILITY_RETRY_ATTEMPTS;
        attempt += 1
    ) {
        if (
            await params.deps.storage.contentEnrichment.hasContentEntity(
                params.entityId,
            )
        ) {
            return true
        }

        await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)))
    }

    return false
}

async function markContentEntityEnrichmentDone(params: {
    deps: FunctionHandlerDeps
    entityId: string
}): Promise<void> {
    try {
        await params.deps.storage.pageInteractions.setContentEntityMetadataStatus(
            {
                contentEntityId: params.entityId,
                status: ENRICHMENT_DONE_STATUS,
            },
        )
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (message.includes('Content entity not found')) {
            return
        }
        throw error
    }
}

async function finalizeEnrichmentFlow(params: {
    deps: FunctionHandlerDeps
    entityId: string
    contentType: EnrichableContentType
    reason?: string
    waitForEnrichment?: boolean
    waitForIndexing?: boolean
    deferIndexing?: boolean
    skipMediaTranscription?: boolean
    resultPromise: Promise<EnrichContentOutput>
    backgroundCompletionPromise?: Promise<EnrichContentOutput>
    processingRequestId?: string
}): Promise<EnrichContentOutput> {
    let result = await params.resultPromise

    if (params.waitForEnrichment && !result.entity && result.success) {
        const entity = await loadContentEntityForEnrichmentOutput({
            deps: params.deps,
            entityId: params.entityId,
        })
        if (entity) {
            result = {
                ...result,
                entity,
            }
        }
    }

    const isYoutubeAlreadyEnrichedNoop =
        (params.contentType === 'youtube' ||
            params.contentType === 'youtubeShorts') &&
        result.success &&
        result.message?.startsWith('No-op: youtube already enriched')

    if (
        result.entity &&
        needsRequiredMediaEnrichment(result.entity, {
            skipTranscripts: params.skipMediaTranscription,
        }) &&
        !isYoutubeAlreadyEnrichedNoop
    ) {
        throw new Error(
            result.message ??
                `Required media enrichment incomplete for ${params.contentType} content entity ${params.entityId}`,
        )
    }

    const shouldAutoMarkEnrichmentDone =
        params.contentType !== 'youtube' &&
        params.contentType !== 'youtubeShorts'

    if (result.success && shouldAutoMarkEnrichmentDone) {
        if (!result.updated && params.reason === 'insert') {
            const marked =
                await markContentEntityEnrichmentDoneOnInsertBootstrap({
                    deps: params.deps,
                    entityId: params.entityId,
                })
            if (!marked) {
                params.deps.services.logger.warn(
                    'Skipping synthetic metadata rewrite because the content entity never became visible after insert',
                    { entityId: params.entityId },
                )
            }
        } else {
            await markContentEntityEnrichmentDone({
                deps: params.deps,
                entityId: params.entityId,
            })
        }
    }

    if (params.reason === 'insert') {
        const isVisible = await waitForContentEntityVisibility({
            deps: params.deps,
            entityId: params.entityId,
        })
        if (!isVisible) {
            params.deps.services.logger.warn(
                'Skipping index-content handoff because the content entity never became visible after insert',
                { entityId: params.entityId },
            )
            return result
        }
    }

    // Tag against required persisted content.
    if (result.success && !params.deferIndexing) {
        const processingRequest = params.processingRequestId
            ? await params.deps.storage.contentProcessing.loadRequest(
                  params.processingRequestId,
              )
            : null
        const persistedEntity = await loadContentEntityForEnrichmentOutput({
            deps: params.deps,
            entityId: params.entityId,
        })
        if (
            (!processingRequest ||
                processingRequest.auto_tagging_status === 'pending') &&
            persistedEntity &&
            !needsRequiredMediaEnrichment(persistedEntity)
        ) {
            scheduleAutoTagContentInvocation({
                deps: params.deps,
                entityId: params.entityId,
                contentType: params.contentType,
                processingRequestId: params.processingRequestId,
            })
        }
    }

    const completeDownstreamWork = async (): Promise<void> => {
        if (params.deferIndexing) {
            return
        }
        if (params.waitForIndexing) {
            await invokeIndexContentFunction({
                deps: params.deps,
                entityId: params.entityId,
                contentType: params.contentType,
                processingRequestId: params.processingRequestId,
            })
        } else {
            const indexingPromise = scheduleIndexContentInvocation({
                deps: params.deps,
                entityId: params.entityId,
                contentType: params.contentType,
                processingRequestId: params.processingRequestId,
            })
            if (params.backgroundCompletionPromise) {
                await indexingPromise
            }
        }
    }

    if (
        params.backgroundCompletionPromise &&
        params.contentType !== 'web' &&
        params.contentType !== 'substack'
    ) {
        // Index the final persisted content without holding the required-media response.
        const completionPromise = params.backgroundCompletionPromise.then(
            completeDownstreamWork,
        )
        if (params.waitForIndexing) {
            await completionPromise
        } else {
            scheduleEnrichmentPromise({
                deps: params.deps,
                promise: completionPromise,
                contentType: params.contentType,
                phase: 'background',
                payload: {
                    entity_id: params.entityId,
                    type: params.contentType,
                    reason: params.reason,
                    waitForEnrichment: params.waitForEnrichment,
                    waitForIndexing: params.waitForIndexing,
                    skipMediaTranscription: params.skipMediaTranscription,
                    processingRequestId: params.processingRequestId,
                },
            })
        }
    } else {
        if (params.backgroundCompletionPromise) {
            // Page summaries do not alter canonical page chunks or gate indexing.
            scheduleEnrichmentPromise({
                deps: params.deps,
                promise: params.backgroundCompletionPromise,
                contentType: params.contentType,
                phase: 'background',
                payload: {
                    entity_id: params.entityId,
                    type: params.contentType,
                    processingRequestId: params.processingRequestId,
                },
            })
        }
        await completeDownstreamWork()
    }

    // Content-type enrichers return metadata snapshots. Lifecycle state lives
    // outside metadata and may have advanced while downstream work completed.
    if (result.success && result.entity) {
        const lifecycleStatus =
            await params.deps.storage.contentEnrichment.getContentEntityLifecycleStatus(
                result.entity.id,
            )
        const entity = {
            ...result.entity,
            status: lifecycleStatus ?? undefined,
        }
        result = {
            ...result,
            entity,
        }
    }

    return result
}

function scheduleEnrichmentPromise(params: {
    deps: FunctionHandlerDeps
    promise: Promise<unknown>
    contentType: EnrichableContentType
    phase: 'background'
    payload: {
        entity_id: string
        type?: string
        reason?: string
        waitForEnrichment?: boolean
        waitForIndexing?: boolean
        skipMediaTranscription?: boolean
        skipBilling?: boolean
        processingRequestId?: string
        takeId?: string
    }
}): void {
    const waitUntil = getEdgeRuntimeWaitUntil()
    if (waitUntil) {
        waitUntil(params.promise)
        return
    }

    if (params.deps.backgroundTaskTracker) {
        params.deps.backgroundTaskTracker.track({
            functionName: 'enrich-content',
            promise: params.promise,
            contextLabel: `enrich-content:${params.contentType}:${params.phase}`,
            payload: params.payload,
        })
        return
    }

    void params.promise
}

export class ContentEnrichmentLogic {
    constructor(private readonly deps: FunctionHandlerDeps) {}

    async enrichContent(
        payload: EnrichContentInput,
    ): Promise<EnrichContentOutput> {
        const deps = this.deps
        const entityId = payload.entity_id?.trim()
        if (!entityId) {
            return {
                success: true,
                updated: false,
                message: 'No-op: missing entity_id',
            }
        }

        const contentType = await resolveContentType({
            deps,
            entityId,
            type: payload.type,
        })

        if (
            !contentType ||
            !ENRICHABLE_CONTENT_TYPES.has(contentType as EnrichableContentType)
        ) {
            return {
                success: true,
                updated: false,
                message: `No-op: enrichment unsupported for ${contentType ?? 'unknown type'}`,
            }
        }

        const resolvedContentType = contentType as EnrichableContentType

        const nextPayload = {
            entity_id: entityId,
            reason: payload.reason,
            // Request the required/background split even for asynchronous saves.
            waitForEnrichment: true,
            waitForIndexing: payload.waitForIndexing,
            skipMediaTranscription: payload.skipMediaTranscription,
            skipBilling: payload.skipBilling,
            provider: payload.provider,
            processingRequestId: payload.processingRequestId,
            takeId: payload.takeId,
        }

        let result: EnrichContentResult

        switch (resolvedContentType) {
            case 'chatThread':
            case 'chatgpt':
            case 'claude':
            case 'pdf':
            case 'substackPublication':
            case 'transcribedMedia':
                result = {
                    success: true,
                    updated: false,
                    message: `No-op: ${contentType} indexing bootstrap only`,
                }
                break
            case 'web':
            case 'substack': {
                const enrichWebContent = await loadWebEnricher()
                result = await enrichWebContent(nextPayload, deps)
                break
            }
            case 'selector': {
                const enrichSelectorContent = await loadSelectorEnricher()
                result = await enrichSelectorContent(nextPayload, deps)
                break
            }
            case 'annotation': {
                result =
                    await deps.contentEnrichmentWorkflow.enrichAnnotationContent(
                        nextPayload,
                        deps,
                    )
                break
            }
            case 'youtube':
            case 'youtubeShorts': {
                result =
                    await deps.contentEnrichmentWorkflow.enrichYoutubeContent(
                        nextPayload,
                        deps,
                    )
                break
            }
            case 'twitter': {
                result =
                    await deps.contentEnrichmentWorkflow.enrichTwitterContent(
                        nextPayload,
                        deps,
                        {
                            transcribeMediaUrlCandidatesWithBilling,
                            identifyTranscriptSpeakerIds,
                            reportAsyncEnrichmentIssue,
                            enrichVideoMediaSummaries,
                            hasMissingVideoMediaSummaries,
                            createDeferredEnrichContentResult,
                            analyzeRemoteImageForIndexing:
                                deps.imageAnalysisWorkflow
                                    .analyzeRemoteImageForIndexing,
                            analyzeTransformedStorageImage:
                                deps.imageAnalysisWorkflow
                                    .analyzeTransformedStorageImage,
                            analyzeImage:
                                deps.imageAnalysisWorkflow.analyzeImage,
                        },
                    )
                break
            }
            case 'twitterProfile': {
                result =
                    await deps.contentEnrichmentWorkflow.enrichTwitterProfileContent(
                        nextPayload,
                        deps.userId,
                    )
                break
            }
            case 'linkedin': {
                result =
                    await deps.contentEnrichmentWorkflow.enrichLinkedInContent(
                        nextPayload,
                        deps,
                    )
                break
            }
            case 'linkedinCompany':
            case 'linkedinProfile': {
                result =
                    await deps.contentEnrichmentWorkflow.enrichLinkedInProfileContent(
                        nextPayload,
                        deps,
                    )
                break
            }
            case 'youtubeChannel': {
                result =
                    await deps.contentEnrichmentWorkflow.enrichYoutubeChannelContent(
                        nextPayload,
                        deps,
                    )
                break
            }
            case 'tiktok': {
                result =
                    await deps.tiktokEnrichmentWorkflow.enrichTiktokContent(
                        nextPayload,
                        deps.userId,
                    )
                break
            }
            case 'rumble': {
                result =
                    await deps.contentEnrichmentWorkflow.enrichRumbleContent(
                        nextPayload,
                        deps,
                    )
                break
            }
            case 'rumbleChannel': {
                result =
                    await deps.contentEnrichmentWorkflow.enrichRumbleChannelContent(
                        nextPayload,
                        deps,
                    )
                break
            }
            case 'facebook': {
                result =
                    await deps.contentEnrichmentWorkflow.enrichFacebookContent(
                        nextPayload,
                        deps,
                        {
                            transcribeMediaUrlCandidatesWithBilling,
                            identifyTranscriptSpeakerIds,
                            reportAsyncEnrichmentIssue,
                            enrichVideoMediaSummaries,
                            hasMissingVideoMediaSummaries,
                            createDeferredEnrichContentResult,
                        },
                    )
                break
            }
            case 'instagram':
            case 'instagramProfile': {
                result =
                    await deps.contentEnrichmentWorkflow.enrichInstagramContent(
                        nextPayload,
                        deps,
                    )
                break
            }
            case 'image': {
                result =
                    await deps.contentEnrichmentWorkflow.enrichImageContent(
                        nextPayload,
                        deps,
                    )
                break
            }
            case 'reddit': {
                result =
                    await deps.contentEnrichmentWorkflow.enrichRedditContent(
                        nextPayload,
                        deps,
                        {
                            transcribeMediaUrlCandidatesWithBilling,
                            identifyTranscriptSpeakerIds,
                            reportAsyncEnrichmentIssue,
                            enrichVideoMediaSummaries,
                            hasMissingVideoMediaSummaries,
                            createDeferredEnrichContentResult,
                        },
                    )
                break
            }
            case 'subreddit': {
                result =
                    await deps.contentEnrichmentWorkflow.enrichSubredditContent(
                        nextPayload,
                        deps,
                        {
                            transcribeMediaUrlCandidatesWithBilling,
                            identifyTranscriptSpeakerIds,
                            reportAsyncEnrichmentIssue,
                            enrichVideoMediaSummaries,
                            hasMissingVideoMediaSummaries,
                            createDeferredEnrichContentResult,
                        },
                    )
                break
            }
            case 'book': {
                result = await deps.contentEnrichmentWorkflow.enrichBookContent(
                    nextPayload,
                    deps,
                )
                break
            }
        }

        const normalizedResult = normalizeEnrichContentResult(result)
        const backgroundResultForFinalization =
            normalizedResult.hasBackgroundWork
                ? normalizedResult.backgroundResult.catch((error) => {
                      reportAsyncEnrichmentIssue({
                          backendSentry: deps.services.backendSentry,
                          error,
                          contentType: resolvedContentType,
                          stage: 'background-enrichment',
                          userId: deps.userId,
                          entityId,
                      })
                      return {
                          success: false,
                          updated: false,
                          message:
                              'Background enrichment failed; indexing required enrichment',
                      }
                  })
                : normalizedResult.backgroundResult
        const finalizePromise = finalizeEnrichmentFlow({
            deps,
            entityId,
            contentType: resolvedContentType,
            reason: payload.reason,
            waitForEnrichment: payload.waitForEnrichment,
            waitForIndexing: payload.waitForIndexing,
            deferIndexing: payload.deferIndexing,
            skipMediaTranscription: payload.skipMediaTranscription,
            resultPromise: normalizedResult.requiredResult,
            backgroundCompletionPromise: normalizedResult.hasBackgroundWork
                ? backgroundResultForFinalization
                : undefined,
            processingRequestId: payload.processingRequestId,
        })

        return finalizePromise
    }
}
