import { Logic } from '@app/common/features/core/logic/logic'
import type { EventEmitter } from '@app/common/features/core/events/event-emitter'
import type { ExtUIEvent } from '@/ui-scripts/types'

export interface VideoActionMenuRequest {
    targetElement: HTMLElement
    startTime: number | null
    placement: 'top-start' | 'bottom-end'
    canShowTranscript: boolean
}

export interface VideoActionMenuLogicState {
    request: VideoActionMenuRequest | null
}

export interface VideoActionMenuLogicDependencies {
    events: EventEmitter<ExtUIEvent>
}

export class VideoActionMenuLogic extends Logic<
    VideoActionMenuLogicDependencies,
    VideoActionMenuLogicState
> {
    private stopFollowingVideo: (() => void) | null = null

    constructor(deps: VideoActionMenuLogicDependencies) {
        super({ deps, initialState: { request: null } })
    }

    protected async onInitialize(): Promise<void> {
        this.listen(this.deps.events, (event) => {
            if (event.type !== 'videoActionMenuRequested') {
                return
            }
            const current = this.state.request
            // A second click on the same button toggles the menu closed.
            if (current?.targetElement === event.targetElement) {
                this.close()
                return
            }
            this.setState({
                request: {
                    targetElement: event.targetElement,
                    startTime: event.startTime,
                    placement: event.placement ?? 'top-start',
                    canShowTranscript: event.canShowTranscript ?? true,
                },
            })
            this.followVideo(event.video ?? null)
        })
    }

    close = (): void => {
        this.followVideo(null)
        this.setState({ request: null })
    }

    /** Keeps the menu's timestamp on the video's playback time while open. */
    private followVideo(video: HTMLVideoElement | null): void {
        this.stopFollowingVideo?.()
        this.stopFollowingVideo = null
        if (!video) {
            return
        }
        const update = () => {
            const request = this.state.request
            if (!request || !Number.isFinite(video.currentTime)) {
                return
            }
            this.setState({
                request: { ...request, startTime: video.currentTime },
            })
        }
        video.addEventListener('timeupdate', update)
        video.addEventListener('seeked', update)
        this.stopFollowingVideo = this.registerCleanup(() => {
            video.removeEventListener('timeupdate', update)
            video.removeEventListener('seeked', update)
        })
    }

    // The dropdown closes itself before running an item's action, so the
    // request is passed in rather than read back from state.
    ask = (
        request: VideoActionMenuRequest,
        event: { shiftKey: boolean },
    ): void => {
        this.emitAction('ask', request, event.shiftKey)
    }

    addTimestampNote = (request: VideoActionMenuRequest): void => {
        this.emitAction('addTimestampNote', request)
    }

    showTranscript = (request: VideoActionMenuRequest): void => {
        this.emitAction('transcript', request)
    }

    private emitAction(
        action: 'ask' | 'addTimestampNote' | 'transcript',
        request: VideoActionMenuRequest,
        shiftKey = false,
    ): void {
        this.close()
        this.deps.events.emitDetached({
            type: 'videoActionRequested',
            action,
            targetElement: request.targetElement,
            startTime: request.startTime,
            shiftKey,
        })
    }
}
