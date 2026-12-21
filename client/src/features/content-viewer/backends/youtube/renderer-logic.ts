import { Effect } from 'effect'
import { LatestRequest } from '@app/common/features/cancellation/latest-request'
import { Logic } from '@app/common/features/core/logic/logic'
import { runTask } from '@app/common/features/core/logic/logic-task'
import type { YoutubeVideoLikeContentEntity } from '@app/common/features/page-interactions/types'
import { getYoutubePreferredSummary } from '@app/common/features/youtube/utils/media'
import { splitTranscriptSummaryReferences } from '@app/common/features/youtube/utils/summary-references'
import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import {
    getYoutubeChannelAvatarFallbackUrls,
    getYoutubeChannelAvatarUrl,
} from '@/features/search/ui/result-cards/youtube-utils'
import type { OptionsContextType } from '@/options-script/types'
import { createViewerContentInProcessBridge } from '../../in-process-bridge'

export interface YoutubeDocumentRendererLogicDependencies {
    context: OptionsContextType
    videoId: string
    documentKey: string
    entity: YoutubeVideoLikeContentEntity
    onDocumentRendered?: () => void
}

export interface YoutubeDocumentRendererLogicState {
    actionBarMountPoint: HTMLDivElement | null
    channel: ReturnType<typeof getChannel>
    summary: ReturnType<typeof splitTranscriptSummaryReferences> | undefined
    seekFailed: boolean
}

function getSummary(entity: YoutubeVideoLikeContentEntity) {
    const text = getYoutubePreferredSummary(entity)?.value
    return text ? splitTranscriptSummaryReferences(text) : undefined
}

function getChannel({
    entity,
    context,
}: Pick<YoutubeDocumentRendererLogicDependencies, 'entity' | 'context'>) {
    const title = entity.channel_title?.trim()
    if (!title) return undefined
    const { runtimeConfig } = context.services
    return {
        title,
        initial: title.charAt(0).toUpperCase(),
        avatarUrl: getYoutubeChannelAvatarUrl(entity, runtimeConfig),
        avatarFallbackUrls: getYoutubeChannelAvatarFallbackUrls(
            entity,
            runtimeConfig,
        ),
    }
}

export class YoutubeDocumentRendererLogic extends Logic<
    {} & { initialInputs: YoutubeDocumentRendererLogicDependencies },
    YoutubeDocumentRendererLogicState
> {
    hasReportedReady = false
    private ready = false
    private seekRequest = new LatestRequest(this.signal)
    readonly bridge = createViewerContentInProcessBridge({
        context: this.currentInputs.context,
    })

    constructor(
        deps: {} & { initialInputs: YoutubeDocumentRendererLogicDependencies },
    ) {
        super({
            deps,
            initialState: {
                actionBarMountPoint: null,
                channel: getChannel(deps.initialInputs),
                summary: getSummary(deps.initialInputs.entity),
                seekFailed: false,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.seekRequest = new LatestRequest(this.signal)
        this.ready = true
        this.reportRendered()
    }

    protected onInputsChange(
        previous: YoutubeDocumentRendererLogicDependencies,
    ): void {
        if (previous.videoId !== this.currentInputs.videoId) {
            this.seekRequest.cancel()
        }
        if (previous.entity !== this.currentInputs.entity) {
            this.setState({
                channel: getChannel(this.currentInputs),
                summary: getSummary(this.currentInputs.entity),
            })
        }
        this.bridge.context = this.currentInputs.context
        if (
            this.ready &&
            this.renderedDocumentKey !== this.currentInputs.documentKey
        ) {
            this.hasReportedReady = false
            this.reportRendered()
        }
    }

    seekToReference = async (seconds: number): Promise<void> => {
        const { context, videoId } = this.currentInputs
        const signal = this.seekRequest.start()
        if (signal.aborted) return
        this.setState({ seekFailed: false })
        await runTask({
            name: 'seekToReference',
            signal,
            deps: { services: context.services },
            task: () =>
                this.seekToReferenceEffect(seconds, context, videoId, signal),
        })
    }

    private seekToReferenceEffect(
        seconds: number,
        context: OptionsContextType,
        videoId: string,
        signal: AbortSignal,
    ): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const players = yield* Effect.tryPromise({
                try: () => context.services.video.findVideoPlayers(),
                catch: (error) => error,
            })
            if (signal.aborted || videoId !== this.currentInputs.videoId) return
            const player = yield* Effect.try({
                try: () =>
                    players.find(
                        (candidate) =>
                            extractYoutubeIdFromUrl(
                                candidate.getVideoUrl() ?? '',
                            ) === videoId,
                    ),
                catch: (error) => error,
            })
            if (!player) {
                return yield* Effect.fail(
                    new Error('YouTube reader player unavailable'),
                )
            }
            yield* Effect.try({
                try: () => player.setCurrentTime(seconds),
                catch: (error) => error,
            })
        }).pipe(
            Effect.tapError((error) =>
                Effect.sync(() => {
                    if (signal.aborted) return
                    context.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'content-viewer:seek-summary-timestamp',
                            errorClass: 'red',
                        },
                    })
                    this.setState({ seekFailed: true })
                }),
            ),
        )
    }

    setActionBarMountPoint = (
        actionBarMountPoint: HTMLDivElement | null,
    ): void => {
        if (this.state.actionBarMountPoint !== actionBarMountPoint) {
            this.setState({ actionBarMountPoint })
        }
    }

    protected async onCleanup(): Promise<void> {
        this.seekRequest.cancel()
        this.bridge.destroy()
    }

    private reportRendered(): void {
        if (this.hasReportedReady) {
            return
        }

        this.hasReportedReady = true
        this.renderedDocumentKey = this.currentInputs.documentKey
        this.currentInputs.onDocumentRendered?.()
    }

    private renderedDocumentKey: string | null = null
}
