import { Effect } from 'effect'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { runTask } from '@app/common/features/core/logic/logic-task'
import { LatestRequest } from '@/features/cancellation/latest-request'
import { blobToBase64 } from '@/utils/blob-utils.browser'
import { parseTimestamp } from '@app/common/utils/format-time'
import type { CSContextType } from '@/content-script/types'
import type { TranscriptSegment } from '@app/common/features/transcript-display/types'
import type { VideoMetadata } from '@app/common/features/media-transcription/types'

function areStringArraysEqual(
    left: string[] | undefined,
    right: string[] | undefined,
): boolean {
    if (left === right) {
        return true
    }
    if (!left || !right || left.length !== right.length) {
        return false
    }
    return left.every((value, index) => value === right[index])
}

export interface VideoTranscriptSidebarLogicState {
    transcript: TranscriptSegment[] | null
    loadState: TaskState
    loadError: string | null
    searchTerm: string
    videoTime: number
}

export interface VideoTranscriptSidebarLogicDependencies extends CSContextType {
    videoElement?: HTMLVideoElement
    videoMetadata?: VideoMetadata
    videoIdentifiers?: string[]
}

type VideoTranscriptSidebarInputs = Omit<
    VideoTranscriptSidebarLogicDependencies,
    'services' | 'globalLogic' | 'bgModules' | 'storage'
>

export class VideoTranscriptSidebarLogic extends Logic<
    Pick<
        VideoTranscriptSidebarLogicDependencies,
        'services' | 'globalLogic' | 'bgModules' | 'storage'
    > & {
        initialInputs: VideoTranscriptSidebarInputs
    },
    VideoTranscriptSidebarLogicState
> {
    constructor(
        deps: Pick<
            VideoTranscriptSidebarLogicDependencies,
            'services' | 'globalLogic' | 'bgModules' | 'storage'
        > & {
            initialInputs: VideoTranscriptSidebarInputs
        },
    ) {
        super({
            deps,
            initialState: {
                transcript: null,
                loadState: 'pristine',
                loadError: null,
                searchTerm: '',
                videoTime: 0,
            },
        })
    }

    private lastSeekTime: number | null = null
    private lastSeekTimestamp: number = 0
    private subscribedVideo: HTMLVideoElement | undefined
    private transcriptRequest = new LatestRequest(this.signal)

    private onTimeUpdate = () => {
        if (this.currentInputs.videoElement) {
            const currentTime = this.currentInputs.videoElement.currentTime

            if (this.lastSeekTime !== null) {
                const timeSinceSeek = Date.now() - this.lastSeekTimestamp
                const isCloseToSeek =
                    Math.abs(currentTime - this.lastSeekTime) < 2

                if (timeSinceSeek < 2000 && !isCloseToSeek) {
                    return
                }
                this.lastSeekTime = null
            }

            this.setState({ videoTime: currentTime })
        }
    }

    disconnectVideo = (): void => {
        this.transcriptRequest.cancel()
        this.subscribedVideo?.removeEventListener(
            'timeupdate',
            this.onTimeUpdate,
        )
        this.subscribedVideo = undefined
        this.lastSeekTime = null
    }

    protected async onInitialize() {
        this.transcriptRequest = new LatestRequest(this.signal)
        this.bindVideo()
    }

    protected onInputsChange(previous: VideoTranscriptSidebarInputs): void {
        if (previous.videoElement !== this.currentInputs.videoElement) {
            this.bindVideo()
            return
        }

        if (!this.hasTranscriptSource(this.currentInputs)) {
            this.clearTranscriptState()
            return
        }

        const hadSource = this.hasTranscriptSource(previous)
        const identifiersChanged = !areStringArraysEqual(
            previous.videoIdentifiers,
            this.currentInputs.videoIdentifiers,
        )
        if (!hadSource || identifiersChanged) {
            void this.loadTranscript()
        }
    }

    protected async onCleanup() {
        this.disconnectVideo()
    }

    setSearchTerm = (searchTerm: string) => {
        this.setState({ searchTerm })
    }

    loadTranscript = async () => {
        const { videoElement, videoIdentifiers } = this.currentInputs
        const videoMetadata = this.currentInputs.videoMetadata

        if (!videoElement || !videoMetadata || !videoIdentifiers?.length) {
            return
        }

        // Ensure metadata is complete
        const requestMetadata: VideoMetadata = {
            ...videoMetadata,
            duration:
                videoMetadata.duration && !isNaN(videoMetadata.duration)
                    ? videoMetadata.duration
                    : videoElement.duration,
            page_url: videoMetadata.page_url || window.location.href,
            page_title: videoMetadata.page_title || document.title,
        }

        const requestSignal = this.transcriptRequest.start()
        if (requestSignal.aborted || this.signal.aborted) {
            return
        }
        this.setState({
            transcript: null,
            loadState: 'running',
            loadError: null,
        })

        const outcome = await runTask({
            name: 'loadTranscript',
            signal: requestSignal,
            deps: this.deps,
            task: () =>
                Effect.tryPromise({
                    try: async () => {
                        const transcript = await this.readTranscript({
                            videoElement,
                            videoMetadata: requestMetadata,
                            videoIdentifiers,
                            signal: requestSignal,
                        })
                        if (
                            requestSignal.aborted ||
                            this.signal.aborted ||
                            transcript === null
                        ) {
                            return
                        }
                        this.setState({
                            transcript,
                            loadState: 'success',
                        })
                    },
                    catch: (error) => error,
                }),
        })

        if (
            requestSignal.aborted ||
            this.signal.aborted ||
            outcome.kind === 'interrupted' ||
            outcome.kind === 'success'
        ) {
            return
        }

        const error =
            outcome.kind === 'error'
                ? outcome.error
                : new Error(outcome.message)
        this.deps.services.logger.error('Failed to load video transcript', {
            error,
        })
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'VideoTranscriptSidebarLogic.loadTranscript',
                errorClass: 'red',
            },
        })
        this.setState({
            loadState: 'error',
            loadError:
                error instanceof Error
                    ? error.message
                    : 'Failed to load transcript',
        })
    }

    handleSegmentClick = (segment: TranscriptSegment) => {
        const { videoElement } = this.currentInputs
        if (videoElement) {
            const time = parseTimestamp(segment.offset as string)
            this.lastSeekTime = time
            this.lastSeekTimestamp = Date.now()
            this.setState({ videoTime: time })
            videoElement.currentTime = time
        }
    }

    private hasTranscriptSource(inputs: VideoTranscriptSidebarInputs): boolean {
        return Boolean(
            inputs.videoElement &&
            inputs.videoMetadata &&
            inputs.videoIdentifiers?.length,
        )
    }

    private clearTranscriptState(): void {
        this.transcriptRequest.cancel()
        if (
            this.state.transcript !== null ||
            this.state.loadState !== 'pristine' ||
            this.state.loadError !== null
        ) {
            this.setState({
                transcript: null,
                loadState: 'pristine',
                loadError: null,
            })
        }
    }

    private async readTranscript({
        videoElement,
        videoMetadata,
        videoIdentifiers,
        signal,
    }: {
        videoElement: HTMLVideoElement
        videoMetadata: VideoMetadata
        videoIdentifiers: string[]
        signal: AbortSignal
    }): Promise<TranscriptSegment[] | null> {
        const existingTranscription =
            await this.deps.bgModules.mediaTranscription.findExistingTranscription(
                videoIdentifiers,
                { signal },
            )
        if (signal.aborted || this.signal.aborted) {
            return null
        }

        if (existingTranscription) {
            return existingTranscription.transcript
        }

        // The server fetches and transcribes remote media URLs; only
        // page-local blob: sources are extracted in the browser.
        const audioUrl =
            await this.deps.services.audioExtraction.getServerTranscriptionUrl(
                videoElement,
                videoMetadata,
            )
        if (signal.aborted || this.signal.aborted) {
            return null
        }

        let audioBase64: string | null = null
        if (audioUrl == null) {
            const { audioBlob } =
                await this.deps.services.audioExtraction.extractAudioFromVideo(
                    videoElement,
                    { signal },
                )
            if (signal.aborted || this.signal.aborted) {
                return null
            }
            audioBase64 = await blobToBase64(
                audioBlob,
                this.deps.services.browserFile,
            )
            if (signal.aborted || this.signal.aborted) {
                return null
            }
        }

        const result =
            await this.deps.bgModules.mediaTranscription.transcribeMedia(
                audioBase64,
                videoMetadata,
                videoIdentifiers,
                audioUrl ?? undefined,
            )
        if (signal.aborted || this.signal.aborted) {
            return null
        }

        return result.transcript
    }

    private bindVideo(): void {
        this.disconnectVideo()
        const { videoElement } = this.currentInputs
        this.subscribedVideo = videoElement
        if (videoElement) {
            videoElement.addEventListener('timeupdate', this.onTimeUpdate, {
                signal: this.signal,
            })
        }
        if (this.hasTranscriptSource(this.currentInputs)) {
            void this.loadTranscript()
        } else {
            this.clearTranscriptState()
        }
    }
}
