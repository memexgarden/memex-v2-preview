import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { GlobalUIReader } from '@/features/global-ui-state/types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type {
    ContentEntity,
    SelectorEntity,
    YoutubeContentEntity,
} from '@app/common/features/page-interactions/types'
import { mapUserTimedSelectorContentIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import type { YoutubeIframeApiPlayer } from '../../types'

export interface VideoMiniPlayerLogicState {
    size: { width: number; height: number }
    position: { x: number; y: number }
    youtubeId: string
    startTime?: number
    player: YoutubeIframeApiPlayer | null
    addTimestampState: TaskState
    addTimestampError: string | null
}

export const MINI_PLAYER_HEADER_HEIGHT_PX = 36

export type VideoMiniPlayerLogicDependencies = Omit<
    ExtUIContextType,
    'globalLogic'
> & {
    globalReader: Pick<
        GlobalUIReader,
        | 'state'
        | 'getDefaultHighlightColor'
        | 'hideFullScreenOverlay'
        | 'addContentEntitiesToCache'
    >
    youtubeId: string
    startTime?: number
}

export interface VideoMiniPlayerLogicEvents {
    setSize: { width: number; height: number }
    setPosition: { x: number; y: number }
}

export interface VideoMiniPlayerVideoMetadata {
    title?: string
    channel?: string
}

type VideoMiniPlayerDeps = Pick<
    VideoMiniPlayerLogicDependencies,
    'services' | 'globalReader' | 'bgModules' | 'storage'
>
type VideoMiniPlayerProps = Omit<
    VideoMiniPlayerLogicDependencies,
    keyof VideoMiniPlayerDeps | 'globalState'
>

export class VideoMiniPlayerLogic extends Logic<
    VideoMiniPlayerDeps & { initialInputs: VideoMiniPlayerProps },
    VideoMiniPlayerLogicState
> {
    readonly playerRef: { current: HTMLDivElement | null } = { current: null }
    private internalPlayer: YoutubeIframeApiPlayer | null = null
    private hasInitializedPlayer = false
    private isFirstLoad = true
    private latestYoutubeId: string | null = null
    private latestStartTime: number | undefined

    constructor(
        deps: VideoMiniPlayerDeps & { initialInputs: VideoMiniPlayerProps },
    ) {
        const props = deps.initialInputs

        const width = 400
        const height = 225 + MINI_PLAYER_HEADER_HEIGHT_PX
        super({
            deps,
            initialState: {
                size: { width, height },
                position: {
                    x: window.innerWidth - (width + 40),
                    y: window.innerHeight - (height + 100),
                },
                youtubeId: props.youtubeId,
                startTime: props.startTime,
                player: null,
                addTimestampState: 'pristine',
                addTimestampError: null,
            },
        })
    }

    protected onInputsChange(previous: VideoMiniPlayerProps): void {
        if (
            this.hasInitializedPlayer &&
            (previous.youtubeId !== this.currentInputs.youtubeId ||
                previous.startTime !== this.currentInputs.startTime)
        ) {
            this.applyVideoToPlayer()
        }
    }

    protected async onInitialize(): Promise<void> {
        this.signal.addEventListener(
            'abort',
            () => {
                this.internalPlayer?.destroy()
                this.internalPlayer = null
            },
            { once: true },
        )

        if (!this.hasInitializedPlayer) {
            this.hasInitializedPlayer = true
            this.latestYoutubeId = this.currentInputs.youtubeId
            this.latestStartTime = this.currentInputs.startTime
            void this.loadPlayer()
            return
        }

        this.applyVideoToPlayer()
    }

    protected async onCleanup(): Promise<void> {
        this.internalPlayer?.destroy()
        this.internalPlayer = null
        this.hasInitializedPlayer = false
        this.isFirstLoad = true
        this.latestYoutubeId = null
        this.latestStartTime = undefined
    }

    setSize = (width: number, height: number) => {
        this.setState({ size: { width, height } })
    }

    setPosition = (x: number, y: number) => {
        this.setState({ position: { x, y } })
    }

    closePlayer = () => {
        this.deps.globalReader.hideFullScreenOverlay()
    }

    addCurrentTimestampToLastActiveEditorForPlayer = async () => {
        await this.addCurrentTimestampToLastActiveEditor(
            this.state.player?.getCurrentTime?.(),
            this.getPlayerMetadata(),
        )
    }

    openTranscriptForPlayer = () => {
        this.openTranscript(this.getPlayerMetadata())
    }

    openNotesForPlayer = () => {
        this.openNotes(this.getPlayerMetadata())
    }

    addCurrentTimestampToLastActiveEditor = async (
        currentTime: number | undefined,
        metadata?: VideoMiniPlayerVideoMetadata,
    ) => {
        if (currentTime == null || Number.isNaN(currentTime)) {
            this.currentInputs.events.emitDetached({
                type: 'showError',
                errorCategory: 'yellow',
                message: 'Could not read the current video timestamp.',
            })
            return
        }

        const signal = this.signal
        const addTimestamp = (async () => {
            const selector = await this.createTimestampSelector({
                startTime: currentTime,
                metadata,
                signal,
            })
            if (!selector || signal.aborted) return
            this.currentInputs.events.emitDetached({
                type: 'editorCommandRequested',
                target: 'editor',
                routing: 'last-active-editor',
                operations: [
                    {
                        type: 'insertReference',
                        contentEntityId: selector.id,
                        contentEntity: selector,
                    },
                    {
                        type: 'focus',
                        mode: 'focusWithoutHostScroll',
                        force: true,
                    },
                ],
            })
        })()
        await this.executeTask('addTimestamp', async () => {
            await addTimestamp
        })
        await addTimestamp
    }

    openTranscript = (metadata?: VideoMiniPlayerVideoMetadata) => {
        this.currentInputs.events.emitDetached({
            type: 'dashboardRouteRequested',
            route: 'transcript',
            transcriptContent: {
                type: 'youtube-transcript',
                videoId: this.currentInputs.youtubeId,
                sourceUrl: this.getVideoUrl(),
                title: metadata?.title,
            },
        })
    }

    openNotes = (metadata?: VideoMiniPlayerVideoMetadata) => {
        const videoEntity = this.cacheVideoLocally(metadata)

        this.currentInputs.events.emitDetached({
            type: 'showNotes',
            contentEntityId: videoEntity.id,
        })
    }

    private async createTimestampSelector(params: {
        startTime: number
        metadata?: VideoMiniPlayerVideoMetadata
        signal: AbortSignal
    }): Promise<(SelectorEntity & { unsaved: true }) | undefined> {
        const { startTime, metadata, signal } = params
        const youtubeId = this.currentInputs.youtubeId
        const videoEntity = this.cacheVideoLocally(metadata)
        const userId = this.deps.globalReader.state.user?.id
        if (!userId) {
            throw new Error(
                'User must be authenticated to create video timestamp selectors',
            )
        }

        const color = this.deps.globalReader.getDefaultHighlightColor() ?? 1
        const selectorId = await mapUserTimedSelectorContentIdDeterministic({
            externalId: youtubeId,
            selectorType: 'media_range',
            startTime,
        })
        if (signal.aborted) return
        const now = Date.now()
        const selector: SelectorEntity & { unsaved: true } = {
            id: selectorId,
            type: 'selector',
            selector_type: 'media_range',
            target_id: videoEntity.id,
            external_id: youtubeId,
            start_time: startTime,
            color,
            text: '',
            created_at: now,
            updated_at: now,
            unsaved: true,
        }

        this.deps.globalReader.addContentEntitiesToCache([selector])
        return selector
    }

    private cacheVideoLocally(
        metadata?: VideoMiniPlayerVideoMetadata,
    ): YoutubeContentEntity & { unsaved?: boolean } {
        const cachedEntity = this.findCachedYoutubeEntity()
        if (cachedEntity) {
            return cachedEntity
        }

        const now = Date.now()
        const videoEntity: YoutubeContentEntity & { unsaved: true } = {
            id: this.currentInputs.youtubeId,
            type: 'youtube',
            external_id: this.currentInputs.youtubeId,
            url: this.getVideoUrl(),
            title: metadata?.title ?? '',
            description: metadata?.channel ?? '',
            published_at: now,
            created_at: now,
            updated_at: now,
            unsaved: true,
        }

        this.deps.globalReader.addContentEntitiesToCache([videoEntity])
        return videoEntity
    }

    private findCachedYoutubeEntity():
        | (YoutubeContentEntity & { unsaved?: boolean })
        | undefined {
        return Object.values(this.deps.globalReader.state.contentEntities).find(
            (
                entity,
            ): entity is YoutubeContentEntity & { unsaved?: boolean } => {
                if (entity?.type !== 'youtube') {
                    return false
                }

                const candidate = entity as ContentEntity & {
                    external_id?: string
                    url?: string
                }
                return (
                    candidate.external_id === this.currentInputs.youtubeId ||
                    candidate.id === this.currentInputs.youtubeId ||
                    extractYoutubeIdFromUrl(candidate.url ?? '') ===
                        this.currentInputs.youtubeId
                )
            },
        )
    }

    private getVideoUrl() {
        return `https://www.youtube.com/watch?v=${this.currentInputs.youtubeId}`
    }

    private async loadPlayer(): Promise<void> {
        const signal = this.signal
        const element = this.playerRef.current
        if (signal.aborted || element == null) return

        const { youtubeId, startTime } = this.currentInputs
        try {
            const player =
                await this.deps.services.video.createYoutubeIframeApiPlayer({
                    element,
                    signal,
                    options: {
                        height: '100%',
                        width: '100%',
                        videoId: youtubeId,
                        playerVars: {
                            autoplay: 1,
                            start: Math.floor(startTime ?? 0),
                        },
                        events: {
                            onReady: ({ target }) => {
                                if (!signal.aborted) {
                                    this.handlePlayerReady(target, youtubeId)
                                }
                            },
                        },
                    },
                })
            if (signal.aborted) {
                player.destroy()
                return
            }
            this.internalPlayer = player
        } catch (error) {
            if (signal.aborted) return
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'video-mini-player:load-player',
                    errorClass: 'red',
                },
            })
            this.currentInputs.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message: 'Could not load the YouTube player.',
            })
        }
    }

    private handlePlayerReady(
        player: YoutubeIframeApiPlayer,
        initialYoutubeId: string,
    ): void {
        this.setState({ player })
        this.isFirstLoad = false
        const { youtubeId, startTime } = this.currentInputs
        if (youtubeId !== initialYoutubeId) {
            player.loadVideoById({
                videoId: youtubeId,
                startSeconds: Math.floor(startTime ?? 0),
            })
            return
        }
        this.seekToStartTime(player)
    }

    private applyVideoToPlayer(): void {
        const previousYoutubeId = this.latestYoutubeId
        const previousStartTime = this.latestStartTime
        const { player } = this.state
        this.latestYoutubeId = this.currentInputs.youtubeId
        this.latestStartTime = this.currentInputs.startTime

        if (player == null) {
            return
        }

        if (previousYoutubeId !== this.currentInputs.youtubeId) {
            player.loadVideoById({
                videoId: this.currentInputs.youtubeId,
                startSeconds: this.currentInputs.startTime
                    ? Math.floor(this.currentInputs.startTime)
                    : 0,
            })
        }

        if (
            previousStartTime !== this.currentInputs.startTime &&
            !this.isFirstLoad
        ) {
            this.seekToStartTime(player)
        }
    }

    private seekToStartTime(player: YoutubeIframeApiPlayer): void {
        if (this.currentInputs.startTime === undefined || this.isFirstLoad) {
            return
        }

        player.seekTo(this.currentInputs.startTime, true)
        player.playVideo()
    }

    private getPlayerMetadata(): VideoMiniPlayerVideoMetadata {
        const videoData = this.state.player?.getVideoData?.()
        return {
            title: videoData?.title,
            channel: videoData?.author,
        }
    }
}
