import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type {
    TranscriptSegment,
    FetchTranscriptInput,
} from '@app/common/features/youtube/types'
import {
    FetchTranscriptResult,
    YoutubeTranscriptBackgroundEvent,
    YoutubeTranscriptBackgroundRemoteInterface,
    YoutubeTranscriptBackgroundState,
} from './types'
import type { BackgroundModuleDeps } from '@/background-worker/common'
import { youtubeSegmentsToText } from '@app/common/features/youtube/utils/youtube-segments-to-text'

export interface Deps extends BackgroundModuleDeps {}

type ExecutePagePlaybackRateScript = (injection: {
    target: { tabId: number }
    world: 'MAIN'
    args: [rate: number]
    func: (rate: number) => void
}) => Promise<unknown>

/**
 * Runs inside YouTube's MAIN world via chrome.scripting.executeScript.
 * Must stay self-contained (no closures or module imports) so Chrome can
 * serialize and execute it in the page context.
 */
export function applyYoutubePagePlaybackRate(rate: number): void {
    type YoutubePlayerElement = HTMLElement & {
        getPlaybackRate?: () => number
        setPlaybackRate?: (suggestedRate: number) => void
        getAvailablePlaybackRates?: () => number[]
    }

    const isShorts = window.location.pathname.startsWith('/shorts/')
    const player = (
        isShorts
            ? (document.getElementById('shorts-player') ??
              document.getElementById('movie_player'))
            : (document.getElementById('movie_player') ??
              document.getElementById('shorts-player'))
    ) as YoutubePlayerElement | null

    const video =
        (player?.querySelector(
            'video.html5-main-video',
        ) as HTMLVideoElement | null) ??
        (player?.querySelector('video') as HTMLVideoElement | null) ??
        (document.querySelector(
            'video.html5-main-video',
        ) as HTMLVideoElement | null) ??
        (document.querySelector('video') as HTMLVideoElement | null)

    let playerRate = rate
    if (player && typeof player.setPlaybackRate === 'function') {
        const availableRates =
            typeof player.getAvailablePlaybackRates === 'function'
                ? player.getAvailablePlaybackRates()
                : null
        const validRates = Array.isArray(availableRates)
            ? availableRates.filter(
                  (candidate): candidate is number =>
                      typeof candidate === 'number' &&
                      Number.isFinite(candidate) &&
                      candidate > 0,
              )
            : []
        const minSupportedRate =
            validRates.length > 0 ? Math.min(...validRates) : 0.25
        const maxSupportedRate =
            validRates.length > 0 ? Math.max(...validRates) : 2

        playerRate = Math.min(
            maxSupportedRate,
            Math.max(minSupportedRate, rate),
        )
        try {
            player.setPlaybackRate(playerRate)
        } catch {
            // Ignore player API errors and still update the video element below.
        }
    }

    try {
        const storageKey = 'yt-player-playback-rate'
        const existingRaw = window.sessionStorage.getItem(storageKey)
        const existingParsed = existingRaw ? JSON.parse(existingRaw) : null
        const nextPayload =
            existingParsed && typeof existingParsed === 'object'
                ? {
                      ...existingParsed,
                      data: String(playerRate),
                      creation: Date.now(),
                  }
                : {
                      data: String(playerRate),
                      creation: Date.now(),
                  }
        window.sessionStorage.setItem(storageKey, JSON.stringify(nextPayload))
    } catch {
        // Ignore storage errors in restricted contexts.
    }

    if (video) {
        video.defaultPlaybackRate = rate
        video.playbackRate = rate
    }
}

export class YoutubeTranscriptBackground extends LogicWithRPC<
    Deps,
    YoutubeTranscriptBackgroundState,
    YoutubeTranscriptBackgroundEvent,
    YoutubeTranscriptBackgroundRemoteInterface
> {
    remoteInterface: YoutubeTranscriptBackgroundRemoteInterface = {
        fetchTranscript: this.fetchTranscript,
        generateTranscriptFromAudio: this.generateTranscriptFromAudio,
        setPagePlaybackRate: this.setPagePlaybackRate,
        events: this.events,
    }

    constructor(deps: Deps) {
        super({ deps, initialState: {} })
    }

    async fetchTranscript(
        videoId: string,
        language: string,
    ): Promise<FetchTranscriptResult> {
        return this.callFetchTranscript({ videoId, language })
    }

    async generateTranscriptFromAudio(
        videoId: string,
        language: string,
    ): Promise<FetchTranscriptResult> {
        return this.callFetchTranscript({ videoId, language, source: 'audio' })
    }

    async setPagePlaybackRate(rate: number): Promise<void> {
        if (!Number.isFinite(rate) || rate <= 0) {
            return
        }

        const tabId = this.rpcContext?.callingTabId
        if (tabId == null) {
            return
        }

        const scripting = this.deps.webExtAPIs?.scripting
        if (!scripting || typeof scripting.executeScript !== 'function') {
            return
        }

        try {
            await (
                scripting.executeScript as unknown as ExecutePagePlaybackRateScript
            )({
                target: { tabId },
                world: 'MAIN',
                args: [rate],
                func: applyYoutubePagePlaybackRate,
            })
        } catch (error) {
            this.deps.services.errorHandling.captureError(error, {
                context: 'youtube:set-page-playback-rate',
                errorClass: 'yellow',
            })
            throw error
        }
    }

    private async callFetchTranscript(
        input: FetchTranscriptInput,
    ): Promise<FetchTranscriptResult> {
        const result = await this.deps.services.cloudFunctions.callFunction(
            'fetch-youtube-transcript',
            input,
            { captureError: true },
        )

        return {
            entityId: result.entityId,
            entity: result.entity,
            transcript: result.transcript,
            transcriptStatus: result.transcriptStatus,
            transcriptText: youtubeSegmentsToText(result.transcript),
        }
    }
}
