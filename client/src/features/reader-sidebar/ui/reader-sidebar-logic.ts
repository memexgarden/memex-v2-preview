import { toastManager } from '@/features/core/ui/coss/toast'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@app/common/features/cancellation/latest-request'
import {
    formatSecondsToHHMMSS,
    parseTimestamp,
} from '@app/common/utils/format-time'
import {
    clusterTranscript,
    getTranscriptClusterDurationBounds,
} from '@app/common/features/youtube/utils/cluster-transcript'
import { extractTwitterVideoTranscriptGroups } from '@app/common/features/twitter/utils/video-transcripts'
import type { TranscriptSegment } from '@app/common/features/transcript-display/types'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { FrontendLogicProps } from '@/features/core/logic/types'
import type { ExtUIContextType, ExtUIEvent } from '@/ui-scripts/types'
import {
    resolveCurrentContentEntity,
    type CachedContentEntity,
} from '@/ui-scripts/content-entity-cache'
import type {
    ContentEntity,
    TranscriptSegmentSelectorEntity,
} from '@app/common/features/page-interactions/types'
import type { SaveContentItemInput } from '@app/common/features/page-interactions/cloud-functions/types'
import { hasSocialPostVideoAwaitingTranscript } from '@app/common/features/page-interactions/utils/required-media-ready'
import {
    getInOrderTranscriptSegments,
    type ContentProcessingTranscriptionProgress,
    type TranscriptionProgressStage,
} from '@app/common/features/media-transcription/transcription-progress'
import { generateUUID } from '@app/common/utils/generate-uuid'
import type { PageInteractionsEvent } from '@/features/page-interactions/background/types'
import type { RpcEvent } from '@/features/web-extension-rpc/types'
import {
    mapCanonicalChunkSelectorContentIdDeterministic,
    mapSharedContentIdDeterministicSync,
} from '@app/common/features/page-interactions/id-policy'
import type { ReaderSidebarContent } from '../types'
import { findCurrentTweetVideoElement } from '@/features/media-transcription/utils/video-metadata'
import { findCurrentSocialPostVideoElement } from '@/features/media-transcription/utils/social-post-video'
import { getTweetIdFromUrl } from '@/features/twitter/utils.ts/extract-twitter-metadata'
import {
    getFirstVideoTranscript,
    hasUnloadedVideoTranscript,
    resolveReaderContent,
} from './reader-content'
import type { FetchTranscriptResult } from '@/features/youtube/background/types'
import type { SavedContentEntityWithJob } from '@/features/page-interactions/background/types'
import { extractPrimaryYoutubeVideoEntry } from '@app/common/features/youtube/utils/media'
import {
    getTranscriptionUsageMicrosForDurationSeconds,
    getTranscriptionUsageMicrosPerHour,
} from '@app/common/features/transcription/billing'
import { formatCreditsPrice } from '@app/common/features/entitlements/utils/usage-balance'
import type { ReaderSidebarLogicState } from './reader-sidebar-types'
export type { ReaderSidebarLogicState } from './reader-sidebar-types'

/** Progress is shown for the first video of the post. */
const TRANSCRIPT_MEDIA_KEY = '0'

/** How often the job transcribing a post is looked up by the post's id. */
const POST_JOB_LOOKUP_INTERVAL_MS = 1_000

/**
 * Unfinished jobs older than this are left over from failed runs, not the
 * current save.
 */
const POST_JOB_LOOKUP_WINDOW_MS = 15 * 60_000

type PostSaveOutcome =
    | { ok: true; saved: SavedContentEntityWithJob }
    | { ok: false; error: unknown }

class TranscriptionWatchCancelledError extends Error {}

export interface ReaderSidebarLogicDependencies extends ExtUIContextType {
    readerContent?: ReaderSidebarContent
}

interface ReaderSidebarLogicDeps extends FrontendLogicProps<
    never,
    never,
    'background'
> {
    api: { background: BackgroundModuleRemoteInterfaces }
    services: ReaderSidebarLogicDependencies['services']
    globalLogic: ReaderSidebarLogicDependencies['globalLogic']
}

type ReaderSidebarLogicInputs = Omit<
    ReaderSidebarLogicDependencies,
    'services' | 'globalLogic' | 'globalState' | 'bgModules' | 'storage'
> & {
    /** Subscribed by the component, so a change refreshes the reader content. */
    currentContentEntity?: CachedContentEntity
}

function getReaderContentKey(
    content: ReaderSidebarContent | null,
): string | null {
    if (content == null) {
        return null
    }

    if (content.type === 'youtube-transcript') {
        return `${content.type}:${content.videoId}`
    }

    if (
        content.type === 'twitter-video-transcript' ||
        content.type === 'social-video-transcript'
    ) {
        return `${content.type}:${content.sourceUrl}`
    }

    return `${content.type}:${content.sourceUrl ?? content.title ?? content.text.slice(0, 80)}`
}

function escapeTranscriptHtml(value: string) {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
}

/** What the transcription progress header shows. */
export function getTranscriptionProgressView(
    transcription: NonNullable<ReaderSidebarLogicState['transcription']>,
): { label: string; progressPercent: number | null } {
    const { stage, completedChunks, totalChunks } = transcription
    if (stage === 'downloading') {
        return { label: 'Downloading video…', progressPercent: null }
    }
    if (stage === 'identifying-speakers') {
        return { label: 'Identifying speakers…', progressPercent: 100 }
    }
    if (stage === 'transcribing' && totalChunks != null && totalChunks > 0) {
        const done = Math.min(completedChunks, totalChunks)
        return {
            label:
                totalChunks > 1
                    ? `Transcribing… ${done} of ${totalChunks} parts done`
                    : 'Transcribing…',
            progressPercent: Math.round((done / totalChunks) * 100),
        }
    }
    return {
        label:
            stage === 'transcribing'
                ? 'Transcribing…'
                : 'Preparing transcript…',
        progressPercent: null,
    }
}

/** The price of transcribing the audio, from the configured transcription price. */
function getAudioTranscriptionCostLabel(
    durationSeconds: number | undefined,
): string {
    if (durationSeconds == null || durationSeconds <= 0) {
        return `${formatCreditsPrice(getTranscriptionUsageMicrosPerHour())}/h`
    }
    const credits = formatCreditsPrice(
        getTranscriptionUsageMicrosForDurationSeconds(durationSeconds),
    )
    return `${credits} ${credits === '1' ? 'credit' : 'credits'}`
}

export class ReaderSidebarLogic extends Logic<
    ReaderSidebarLogicDeps & { initialInputs: ReaderSidebarLogicInputs },
    ReaderSidebarLogicState
> {
    private videoTimePollingInterval: ReturnType<typeof setInterval> | null =
        null
    private lastSeekTime: number | null = null
    private lastSeekTimestamp = 0
    private unsubscribeUIEvents: (() => void) | null = null
    private activePageVideoElement: HTMLVideoElement | null = null
    private contentRequest = new LatestRequest(this.signal)
    private connectionRequest = new LatestRequest(this.signal)
    private connectionSignal = this.signal
    private videoTimeRequest = new LatestRequest(this.connectionSignal)
    private cancelTranscriptionWatch: (() => void) | null = null

    constructor(
        deps: ReaderSidebarLogicDeps & {
            initialInputs: ReaderSidebarLogicInputs
        },
    ) {
        super({
            deps,
            initialState: ((): ReaderSidebarLogicState => {
                const content = resolveReaderContent({
                    ...deps,
                    ...deps.initialInputs,
                    globalState: deps.globalLogic.state,
                })

                return {
                    content,
                    contentKey: getReaderContentKey(content),
                    transcript: null,
                    showTranscript: 'pristine',
                    searchTerm: '',
                    videoTime: 0,
                    copyState: 'pristine',
                    copyError: null,
                    addReferencesState: 'pristine',
                    addReferencesError: null,
                    error: null,
                    noCaptions: null,
                    generateTranscriptState: 'pristine',
                    generateTranscriptError: null,
                    transcription: null,
                }
            })(),
        })
    }

    private ready = false

    protected onInputsChange(previous: ReaderSidebarLogicInputs): void {
        const inputs = this.currentInputs
        if (this.ready && previous.events !== inputs.events) {
            this.subscribeToUIEvents()
        }
        if (
            previous.readerContent !== inputs.readerContent ||
            previous.currentContentEntity !== inputs.currentContentEntity ||
            previous.events !== inputs.events
        ) {
            void this.refreshReaderContent()
        }
    }

    private async refreshReaderContent(): Promise<void> {
        if (!this.ready) {
            return
        }
        const content = resolveReaderContent({
            ...this.deps,
            ...this.currentInputs,
            globalState: this.deps.globalLogic.state,
        })
        await this.applyReaderContent(content)
    }

    protected async onInitialize(): Promise<void> {
        this.contentRequest = new LatestRequest(this.signal)
        this.connectionRequest = new LatestRequest(this.signal)
        this.connect()
        await this.applyReaderContent(
            resolveReaderContent({
                ...this.deps,
                ...this.currentInputs,
                globalState: this.deps.globalLogic.state,
            }),
        )
    }

    connect = (): void => {
        if (this.signal.aborted || this.ready) {
            return
        }
        this.ready = true
        this.connectionSignal = this.connectionRequest.start()
        this.videoTimeRequest = new LatestRequest(this.connectionSignal)
        this.subscribeToUIEvents()
        this.startVideoTimePolling()
        if (this.state.showTranscript === 'running') {
            this.setState({ showTranscript: 'pristine' })
            void this.applyReaderContent(this.state.content)
        }
    }

    private subscribeToUIEvents(): void {
        this.unsubscribeUIEvents?.()
        this.unsubscribeUIEvents = this.currentInputs.events.listen(
            this.handleUIEvent,
        )
    }

    private async applyReaderContent(content: ReaderSidebarContent | null) {
        const { content: previous, contentKey: previousKey } = this.state
        const contentKey = getReaderContentKey(content)
        const shouldReset =
            contentKey !== previousKey ||
            (content?.type === 'text' &&
                previous?.type === 'text' &&
                (content.text !== previous.text ||
                    content.title !== previous.title ||
                    content.sourceUrl !== previous.sourceUrl))

        if (shouldReset) {
            this.contentRequest.cancel()
            this.stopTranscriptionWatch()
            this.setState({
                content,
                contentKey,
                transcript: null,
                showTranscript: 'pristine',
                searchTerm: '',
                videoTime: 0,
                copyState: 'pristine',
                copyError: null,
                error: null,
                noCaptions: null,
                generateTranscriptState: 'pristine',
                generateTranscriptError: null,
                transcription: null,
            })
        }

        const shouldLoad =
            content != null &&
            content.type !== 'text' &&
            (shouldReset || this.state.showTranscript === 'pristine')
        if (shouldReset || shouldLoad) this.startVideoTimePolling()
        if (shouldLoad) await this.loadContent(content)
    }

    protected async onCleanup() {
        this.disconnect()
    }

    disconnect = (): void => {
        this.ready = false
        this.contentRequest.cancel()
        this.connectionRequest.cancel()
        this.stopTranscriptionWatch()
        this.stopVideoTimePolling()
        this.activePageVideoElement = null
        this.unsubscribeUIEvents?.()
        this.unsubscribeUIEvents = null
    }

    setSearchTerm = (searchTerm: string) => {
        this.setState({ searchTerm })
    }

    loadContent = async (
        ...contentOverride: [] | [ReaderSidebarContent | null]
    ) => {
        const signal = this.contentRequest.start()
        const content =
            (contentOverride.length > 0
                ? contentOverride[0]
                : (this.state.content ??
                  resolveReaderContent({
                      ...this.deps,
                      ...this.currentInputs,
                      globalState: this.deps.globalLogic.state,
                  }))) ?? null
        const contentKey = getReaderContentKey(content)

        this.setState({
            content,
            contentKey,
            copyState: 'pristine',
            error: null,
            noCaptions: null,
        })

        if (content == null) {
            this.setState({
                transcript: null,
                showTranscript: 'pristine',
            })
            return
        }

        if (content.type === 'text') {
            this.activePageVideoElement = null
            this.setState({ showTranscript: 'success' })
            return
        }

        this.setState({ showTranscript: 'running' })

        try {
            if (
                content.type === 'twitter-video-transcript' ||
                content.type === 'social-video-transcript'
            ) {
                // The post has a video, so show progress while the post is
                // fetched, before the transcription job reports any.
                this.setState({
                    transcription: {
                        stage: null,
                        completedChunks: 0,
                        totalChunks: null,
                    },
                })
                const transcript =
                    content.type === 'twitter-video-transcript'
                        ? await this.loadTwitterVideoTranscript(content, signal)
                        : await this.loadSocialVideoTranscript(content, signal)
                if (signal.aborted || this.state.contentKey !== contentKey) {
                    return
                }
                this.setState({ transcription: null })

                if (!transcript.length) {
                    this.setState({
                        transcript: null,
                        showTranscript: 'error',
                        error: 'No transcript available',
                    })
                    return
                }

                this.setState({
                    transcript,
                    showTranscript: 'success',
                })
                return
            }

            const result =
                await this.deps.api.background.youtubeTranscripts.fetchTranscript(
                    content.videoId,
                    'en',
                )
            if (signal.aborted) {
                return
            }

            if (!result) {
                this.setState({
                    transcript: null,
                    showTranscript: 'error',
                    error: 'No transcript available',
                })
                return
            }

            this.applyYoutubeTranscriptResult(result)
        } catch (error) {
            if (
                signal.aborted ||
                error instanceof TranscriptionWatchCancelledError ||
                this.state.contentKey !== contentKey
            ) {
                return
            }
            this.setState({
                transcript: null,
                showTranscript: 'error',
                transcription: null,
                error:
                    error instanceof Error
                        ? error.message
                        : 'Failed to load transcript',
            })
        }
    }

    private applyYoutubeTranscriptResult(
        result: NonNullable<FetchTranscriptResult>,
    ) {
        this.deps.globalLogic.addContentEntitiesToCache([result.entity])
        this.deps.globalLogic.setCurrentContentEntity(result.entityId)
        this.currentInputs.events.emitDetached({
            type: 'contentViewerEntityUpdated',
            entity: result.entity,
        })

        if (result.transcriptStatus === 'unavailable') {
            this.setState({
                transcript: [],
                showTranscript: 'success',
                noCaptions: {
                    costLabel: getAudioTranscriptionCostLabel(
                        extractPrimaryYoutubeVideoEntry(result.entity)
                            ?.duration,
                    ),
                },
            })
            return
        }

        const clustered = clusterTranscript({
            transcript: result.transcript,
            ...getTranscriptClusterDurationBounds(result.transcript),
        })

        this.setState({
            transcript: clustered.map((segment) => ({
                offset: formatSecondsToHHMMSS(segment.offset),
                duration: segment.duration,
                text: segment.text,
            })),
            showTranscript: 'success',
            noCaptions: null,
        })
    }

    /** Transcribes the audio of a YouTube video without captions; the user pays. */
    generateTranscriptFromAudio = async () => {
        const content = this.state.content
        if (content?.type !== 'youtube-transcript') {
            return
        }
        const contentKey = this.state.contentKey
        const signal = this.signal

        await this.executeTask('generateTranscript', async () => {
            try {
                // Rule W: the server finishes and stores the transcript even
                // when the sidebar closes meanwhile.
                const result =
                    await this.deps.api.background.youtubeTranscripts.generateTranscriptFromAudio(
                        content.videoId,
                        'en',
                        // Transcription can take longer than the default RPC timeout.
                        { timeoutMs: 0 },
                    )
                if (
                    signal.aborted ||
                    this.state.contentKey !== contentKey ||
                    !result
                ) {
                    return
                }
                this.applyYoutubeTranscriptResult(result)
            } catch (error) {
                this.deps.api.background.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context:
                            'reader-sidebar:generate-transcript-from-audio',
                        errorClass: 'red',
                    },
                })
                throw error
            }
        })
    }

    private async loadTwitterVideoTranscript(
        content: Extract<
            ReaderSidebarContent,
            { type: 'twitter-video-transcript' }
        >,
        signal: AbortSignal,
    ): Promise<TranscriptSegment[]> {
        const tweetId = getTweetIdFromUrl(content.sourceUrl)
        if (!tweetId) {
            throw new Error('Could not identify this post')
        }
        this.activePageVideoElement = findCurrentTweetVideoElement({
            document,
            pageUrl: content.sourceUrl,
        })

        const currentEntity = resolveCurrentContentEntity(
            this.deps.globalLogic.state,
        )
        if (
            currentEntity?.type === 'twitter' &&
            currentEntity.external_id === tweetId
        ) {
            const storedTranscript = extractTwitterVideoTranscriptGroups(
                currentEntity.media,
            )[0]?.segments
            if (storedTranscript?.length) {
                return storedTranscript
            }
            if (hasUnloadedVideoTranscript(currentEntity)) {
                return this.readPostTranscript(currentEntity.id, signal)
            }
        }

        return this.loadPostVideoTranscript(
            {
                data: { type: 'twitter', external_id: tweetId },
                contentEntityId: mapSharedContentIdDeterministicSync({
                    type: 'twitter',
                    externalId: tweetId,
                }),
            },
            signal,
        )
    }

    private async loadSocialVideoTranscript(
        content: Extract<
            ReaderSidebarContent,
            { type: 'social-video-transcript' }
        >,
        signal: AbortSignal,
    ): Promise<TranscriptSegment[]> {
        this.activePageVideoElement = findCurrentSocialPostVideoElement({
            document,
            pageUrl: content.sourceUrl,
        })

        const currentEntity = resolveCurrentContentEntity(
            this.deps.globalLogic.state,
        )
        if (
            currentEntity != null &&
            'media' in currentEntity &&
            currentEntity.url === content.sourceUrl
        ) {
            const storedTranscript = extractTwitterVideoTranscriptGroups(
                currentEntity.media,
            )[0]?.segments
            if (storedTranscript?.length) {
                return storedTranscript
            }
            if (hasUnloadedVideoTranscript(currentEntity)) {
                return this.readPostTranscript(currentEntity.id, signal)
            }
        }

        return this.loadPostVideoTranscript(
            { data: { url: content.sourceUrl } },
            signal,
        )
    }

    /**
     * Saves the post without waiting for its video to be transcribed, then
     * follows the job transcribing it so progress and the transcript so far
     * can be shown while transcription runs.
     */
    private async loadPostVideoTranscript(
        params: {
            data: SaveContentItemInput['data']
            /** Known before saving when the post's id is deterministic. */
            contentEntityId?: string
        },
        signal: AbortSignal,
    ): Promise<TranscriptSegment[]> {
        const pageInteractions = this.deps.api.background.pageInteractions
        const contentKey = this.state.contentKey
        // Until the transcript job is done, a failed save shows in the
        // transcript panel; afterwards it shows as a toast.
        let isSaveFailureShownInPanel = true
        const save: Promise<PostSaveOutcome> = pageInteractions
            .saveContentEntity(
                {
                    data: params.data,
                    skipUserLibrary: true,
                    waitForFetch: true,
                },
                // The fetch includes downloading the post from the platform,
                // which can take longer than the default RPC timeout.
                { timeoutMs: 0 },
            )
            .then(
                (saved): PostSaveOutcome => ({ ok: true, saved }),
                (error: unknown): PostSaveOutcome => ({ ok: false, error }),
            )
        void save.then((outcome) => {
            if (outcome.ok || signal.aborted) {
                return
            }
            this.deps.api.background.errorHandling.events.emitDetached({
                type: 'captureError',
                error: outcome.error,
                options: {
                    context: 'reader-sidebar:save-post-for-transcript',
                    errorClass: 'red',
                },
            })
            if (!isSaveFailureShownInPanel) {
                this.currentInputs.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'red',
                    message:
                        outcome.error instanceof Error
                            ? `Saving this post failed: ${outcome.error.message}`
                            : 'Saving this post failed',
                })
            }
        })

        // The save replies only once the posts this one quotes are saved
        // too, so a post with a known id has its job looked up by that id
        // and followed as soon as the job starts.
        const jobId =
            params.contentEntityId != null
                ? await this.findPostJob({
                      contentEntityId: params.contentEntityId,
                      save,
                      signal,
                  })
                : null
        if (signal.aborted) {
            return []
        }

        if (jobId != null && params.contentEntityId != null) {
            const saveFailure = save.then((outcome) =>
                outcome.ok
                    ? new Promise<never>(() => undefined)
                    : Promise.reject(outcome.error),
            )
            try {
                await Promise.race([
                    this.watchTranscriptionJob({ jobId, contentKey }),
                    saveFailure,
                ])
            } finally {
                isSaveFailureShownInPanel = false
                // A newer load aborts this one and owns the current watch.
                if (!signal.aborted) {
                    this.stopTranscriptionWatch()
                }
            }
            if (signal.aborted) {
                return []
            }
            return this.readPostTranscript(params.contentEntityId, signal)
        }

        const outcome = await save
        if (signal.aborted) {
            return []
        }
        if (!outcome.ok) {
            throw outcome.error
        }
        const saved = outcome.saved
        this.cachePostEntity(saved)

        if (hasUnloadedVideoTranscript(saved)) {
            return this.readPostTranscript(saved.id, signal)
        }
        const storedTranscript = getFirstVideoTranscript(saved)
        const savedJobId = saved.jobId?.trim()
        if (
            storedTranscript.length > 0 ||
            !savedJobId ||
            !hasSocialPostVideoAwaitingTranscript(saved)
        ) {
            return storedTranscript
        }

        await this.watchTranscriptionJob({ jobId: savedJobId, contentKey })
        if (signal.aborted) {
            return []
        }

        return this.readPostTranscript(saved.id, signal)
    }

    /**
     * Looks up the job enriching the post by the post's id until one is
     * found. Null when the save replies first or the load is cancelled.
     */
    private async findPostJob(params: {
        contentEntityId: string
        save: Promise<PostSaveOutcome>
        signal: AbortSignal
    }): Promise<string | null> {
        let hasSaveReplied = false
        void params.save.then(() => {
            hasSaveReplied = true
        })
        const createdAfter = new Date(
            Date.now() - POST_JOB_LOOKUP_WINDOW_MS,
        ).toISOString()

        // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- hasSaveReplied is flipped asynchronously by params.save.then(...) while the loop awaits each poll
        while (!hasSaveReplied && !params.signal.aborted) {
            let jobId: string | null
            try {
                jobId =
                    await this.deps.api.background.pageInteractions.getActiveContentProcessingJobIdForContentEntity(
                        {
                            contentEntityId: params.contentEntityId,
                            createdAfter,
                        },
                    )
            } catch (error) {
                this.deps.api.background.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'reader-sidebar:find-post-transcription-job',
                        errorClass: 'red',
                    },
                })
                throw error
            }
            if (jobId != null) {
                return jobId
            }
            await Promise.race([
                params.save,
                new Promise((resolve) =>
                    setTimeout(resolve, POST_JOB_LOOKUP_INTERVAL_MS),
                ),
            ])
        }
        return null
    }

    private async readPostTranscript(
        contentEntityId: string,
        signal: AbortSignal,
    ): Promise<TranscriptSegment[]> {
        const [entity] =
            await this.deps.api.background.pageInteractions.getContentEntities({
                contentIds: [contentEntityId],
                includeTranscript: true,
            })
        if (signal.aborted) {
            return []
        }
        if (!entity) {
            throw new Error('Could not retrieve the transcript for this post')
        }
        this.cachePostEntity(entity)
        return getFirstVideoTranscript(entity)
    }

    private cachePostEntity(entity: ContentEntity) {
        this.deps.globalLogic.addContentEntitiesToCache([entity])
        this.currentInputs.events.emitDetached({
            type: 'contentViewerEntityUpdated',
            entity,
        })
    }

    private stopTranscriptionWatch() {
        this.cancelTranscriptionWatch?.()
        this.cancelTranscriptionWatch = null
    }

    /**
     * Resolves once the job's enrichment (which includes transcription) has
     * finished. Meanwhile shows the reported progress and, as chunks arrive,
     * the transcript so far.
     */
    private watchTranscriptionJob(params: {
        jobId: string
        contentKey: string | null
    }): Promise<void> {
        const pageInteractions = this.deps.api.background.pageInteractions
        const subscriptionId = generateUUID()
        this.stopTranscriptionWatch()
        this.setState({
            transcription: {
                stage: null,
                completedChunks: 0,
                totalChunks: null,
            },
        })

        return new Promise<void>((resolve, reject) => {
            let isSettled = false
            let isRefreshing = false
            let isRefreshQueued = false

            const settle = (error?: Error) => {
                if (isSettled) {
                    return
                }
                isSettled = true
                unsubscribeEvents()
                void pageInteractions
                    .unsubscribeFromContentProcessingRealtime({
                        subscriptionId,
                    })
                    .catch(() => undefined)
                if (this.cancelTranscriptionWatch === cancel) {
                    this.cancelTranscriptionWatch = null
                }
                if (error) {
                    reject(error)
                } else {
                    resolve()
                }
            }
            const cancel = () => settle(new TranscriptionWatchCancelledError())

            // Refreshes run one at a time so an older read can't overwrite a
            // newer one; pings that arrive meanwhile trigger one more read.
            const refresh = async () => {
                if (isSettled || this.state.contentKey !== params.contentKey) {
                    return
                }
                if (isRefreshing) {
                    isRefreshQueued = true
                    return
                }
                isRefreshing = true
                try {
                    do {
                        isRefreshQueued = false
                        const [status, progress] = await Promise.all([
                            pageInteractions.getContentProcessingJobStatus({
                                jobId: params.jobId,
                            }),
                            pageInteractions.getContentProcessingTranscriptionProgress(
                                { jobId: params.jobId },
                            ),
                        ])
                        if (
                            isSettled ||
                            this.state.contentKey !== params.contentKey
                        ) {
                            return
                        }
                        if (progress) {
                            this.applyTranscriptionProgress(progress)
                        }
                        if (!status) {
                            settle(
                                new Error(
                                    'The transcription job was not found',
                                ),
                            )
                            return
                        }
                        if (
                            status.enrichmentStatus === 'completed' ||
                            status.enrichmentStatus === 'skipped'
                        ) {
                            settle()
                            return
                        }
                        if (
                            status.enrichmentStatus === 'failed' ||
                            status.overallStatus === 'failed'
                        ) {
                            settle(
                                new Error(
                                    status.error ??
                                        'Transcribing this video failed',
                                ),
                            )
                            return
                        }
                    } while (isRefreshQueued)
                } catch (error) {
                    settle(
                        error instanceof Error
                            ? error
                            : new Error(String(error)),
                    )
                } finally {
                    isRefreshing = false
                }
            }

            const unsubscribeEvents = pageInteractions.events.listen(
                (rawEvent: PageInteractionsEvent | RpcEvent) => {
                    const event = (
                        rawEvent.type === 'RPC_EVENT'
                            ? rawEvent.args[0]
                            : rawEvent
                    ) as PageInteractionsEvent
                    if (
                        !('subscriptionId' in event) ||
                        event.subscriptionId !== subscriptionId
                    ) {
                        return
                    }
                    if (event.type === 'contentProcessingRealtimeError') {
                        toastManager.add({
                            id: subscriptionId,
                            type: 'error',
                            title: 'Could not receive transcription updates',
                        })
                    } else if (
                        event.type === 'contentProcessingRealtimeReady' ||
                        event.type === 'contentProcessingRealtimeChanged' ||
                        event.type ===
                            'contentProcessingTranscriptionProgressChanged'
                    ) {
                        void refresh()
                    }
                },
            )
            this.cancelTranscriptionWatch = cancel

            pageInteractions
                .subscribeToContentProcessingRealtime({
                    subscriptionId,
                    jobId: params.jobId,
                })
                .then(() => refresh())
                .catch((error: unknown) =>
                    settle(
                        error instanceof Error
                            ? error
                            : new Error(String(error)),
                    ),
                )
        })
    }

    private applyTranscriptionProgress(
        progress: ContentProcessingTranscriptionProgress,
    ) {
        const mediaProgress =
            progress.progressByMediaKey[TRANSCRIPT_MEDIA_KEY] ?? null
        const transcriptSoFar = getInOrderTranscriptSegments(
            progress.chunks,
            TRANSCRIPT_MEDIA_KEY,
        )
        this.setState({
            transcription: {
                stage: mediaProgress?.stage ?? null,
                completedChunks: mediaProgress?.completedChunks ?? 0,
                totalChunks: mediaProgress?.totalChunks ?? null,
            },
            ...(transcriptSoFar.length > 0
                ? { transcript: transcriptSoFar, showTranscript: 'success' }
                : {}),
        })
    }

    handleSegmentClick = (segment: TranscriptSegment) => {
        const selection = window.getSelection()
        if (selection && selection.toString().length > 0) {
            return
        }

        this.jumpToTime(
            typeof segment.offset === 'string'
                ? parseTimestamp(segment.offset)
                : segment.offset,
        )
    }

    addTranscriptSegmentsAsReferences = async (
        segments: TranscriptSegment[],
    ) => {
        const addReferences = (async () => {
            const targetEntity = resolveCurrentContentEntity(
                this.deps.globalLogic.state,
            )
            if (targetEntity == null || segments.length === 0) {
                this.currentInputs.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'yellow',
                    message: 'Could not add this transcript reference.',
                })
                return
            }

            const transcript = this.state.transcript ?? []
            const externalId = targetEntity.external_id ?? targetEntity.id
            const now = Date.now()
            try {
                const selectors = await Promise.all(
                    segments.map(async (segment) => {
                        const index = transcript.findIndex(
                            (candidate) =>
                                candidate.offset === segment.offset &&
                                candidate.text === segment.text,
                        )
                        if (index < 0) {
                            throw new Error(
                                'Transcript segment is no longer loaded',
                            )
                        }

                        const startTime =
                            typeof segment.offset === 'string'
                                ? parseTimestamp(segment.offset)
                                : segment.offset
                        const selector: TranscriptSegmentSelectorEntity = {
                            id: await mapCanonicalChunkSelectorContentIdDeterministic(
                                {
                                    externalId,
                                    fieldKey: 'transcriptSegment',
                                    index,
                                    text: segment.text,
                                },
                            ),
                            type: 'selector',
                            selector_type: 'transcript_chunk',
                            target_id: targetEntity.id,
                            target_entity: targetEntity,
                            external_id: externalId,
                            index,
                            start_time: startTime,
                            end_time:
                                Number.isFinite(segment.duration) &&
                                segment.duration > 0
                                    ? startTime + segment.duration
                                    : undefined,
                            speaker_id: segment.speakerId,
                            text: segment.text,
                            created_at: now,
                            updated_at: now,
                        }

                        return selector
                    }),
                )
                this.deps.globalLogic.addContentEntitiesToCache(selectors)
                this.currentInputs.events.emitDetached({
                    type: 'editorCommandRequested',
                    target: 'agent-chat',
                    routing: 'last-active-editor',
                    operations: [
                        ...selectors.map((selector) => ({
                            type: 'insertReference' as const,
                            contentEntityId: selector.id,
                            contentEntity: selector,
                        })),
                        {
                            type: 'focus' as const,
                            mode: 'focusEndWithoutHostScroll' as const,
                            force: true,
                        },
                    ],
                })
            } catch (error) {
                this.currentInputs.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'yellow',
                    message: 'Could not add this transcript reference.',
                })
                throw error
            }
        })()
        await this.executeTask('addReferences', async () => {
            await addReferences
        })
        await addReferences
    }

    jumpToCurrentTime = () => {
        void this.syncVideoTime()
    }

    /** Copies the selected sections, or the whole transcript when none are selected. */
    copyReaderContent = async (
        format: 'markdown' | 'html' | 'rich-text',
        selectedSegments: TranscriptSegment[] = [],
    ) => {
        const signal = this.signal
        await this.executeTask('copy', async () => {
            const content = this.state.content

            try {
                if (content?.type === 'text') {
                    await this.deps.services.clipboard.copyText(content.text)
                    return
                }

                const transcript =
                    selectedSegments.length > 0
                        ? selectedSegments
                        : (this.state.transcript ?? [])
                const sourceUrl =
                    content?.type === 'youtube-transcript'
                        ? (content.sourceUrl ??
                          `https://www.youtube.com/watch?v=${content.videoId}`)
                        : window.location.href
                const lines = transcript.map((segment) => {
                    const seconds =
                        typeof segment.offset === 'string'
                            ? parseTimestamp(segment.offset)
                            : segment.offset
                    const timestampUrl = `${sourceUrl}${sourceUrl.includes('?') ? '&' : '?'}t=${Math.floor(seconds)}s`
                    return {
                        offset: String(segment.offset),
                        text: segment.text,
                        timestampUrl,
                    }
                })
                const markdown = lines
                    .map(
                        (line) =>
                            `- [${line.offset}](${line.timestampUrl}) ${line.text}`,
                    )
                    .join('\n')
                const html = `<ul>${lines
                    .map(
                        (line) =>
                            `<li><a href="${escapeTranscriptHtml(line.timestampUrl)}">${escapeTranscriptHtml(line.offset)}</a> ${escapeTranscriptHtml(line.text)}</li>`,
                    )
                    .join('')}</ul>`

                if (format === 'rich-text') {
                    await this.deps.services.clipboard.copyRichContent(
                        { html, plainText: markdown },
                        { fallbackText: markdown },
                    )
                } else {
                    await this.deps.services.clipboard.copyText(
                        format === 'html' ? html : markdown,
                    )
                }
            } catch (error) {
                this.deps.api.background.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'reader-sidebar:copy-content',
                        errorClass: 'yellow',
                    },
                })
                if (!signal.aborted) {
                    toastManager.add({
                        type: 'error',
                        title: 'Could not copy reader content',
                    })
                }
                throw error
            }
        })
    }

    private handleUIEvent = async (event: ExtUIEvent) => {
        if (event.type !== 'updateReaderSidebarContent') {
            return
        }

        await this.applyReaderContent(
            event.readerContent ??
                resolveReaderContent({
                    ...this.deps,
                    ...this.currentInputs,
                    globalState: this.deps.globalLogic.state,
                }),
        )
    }

    private startVideoTimePolling() {
        this.stopVideoTimePolling()
        this.videoTimePollingInterval = setInterval(() => {
            void this.syncVideoTime()
        }, 1000)
        void this.syncVideoTime()
    }

    private stopVideoTimePolling() {
        if (this.videoTimePollingInterval == null) {
            return
        }
        clearInterval(this.videoTimePollingInterval)
        this.videoTimePollingInterval = null
    }

    private syncVideoTime = async () => {
        const signal = this.videoTimeRequest.start()
        if (signal.aborted) {
            return
        }
        if (
            this.state.content?.type === 'twitter-video-transcript' ||
            this.state.content?.type === 'social-video-transcript'
        ) {
            const currentTime = this.activePageVideoElement?.currentTime
            if (currentTime != null) {
                this.updateVideoTime(currentTime)
            }
            return
        }

        if (this.state.content?.type !== 'youtube-transcript') {
            return
        }

        const player = await this.deps.services.video.findFirstVideoPlayer()
        if (signal.aborted) {
            return
        }
        const currentTime = player?.getCurrentTime()
        if (currentTime == null) {
            return
        }

        this.updateVideoTime(currentTime)
    }

    private updateVideoTime(currentTime: number) {
        if (this.lastSeekTime !== null) {
            const timeSinceSeek = Date.now() - this.lastSeekTimestamp
            const isCloseToSeek = Math.abs(currentTime - this.lastSeekTime) < 2

            if (timeSinceSeek < 2000 && !isCloseToSeek) {
                return
            }
            this.lastSeekTime = null
        }

        if (Math.abs(this.state.videoTime - currentTime) >= 0.5) {
            this.setState({ videoTime: currentTime })
        }
    }

    private jumpToTime = async (time: number) => {
        const signal = this.connectionSignal
        this.lastSeekTime = time
        this.lastSeekTimestamp = Date.now()
        this.setState({ videoTime: time })

        if (
            this.state.content?.type === 'twitter-video-transcript' ||
            this.state.content?.type === 'social-video-transcript'
        ) {
            if (this.activePageVideoElement) {
                this.activePageVideoElement.currentTime = time
            }
            return
        }

        const player = await this.deps.services.video.findFirstVideoPlayer()
        if (signal.aborted) {
            return
        }
        player?.setCurrentTime(time)
    }
}
