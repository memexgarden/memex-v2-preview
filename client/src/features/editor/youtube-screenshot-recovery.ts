import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import type { VideoPlayer } from '../video/types'

export interface YoutubeScreenshotRecoveryStateParams {
    referenceType?: string | null
    youtubeId?: string
    currentPageUrl: string
}

export interface YoutubeScreenshotRecoveryState {
    canRetryOnCurrentPage: boolean
    shouldOfferOpenVideo: boolean
}

export function getYoutubeScreenshotRecoveryState(
    params: YoutubeScreenshotRecoveryStateParams,
): YoutubeScreenshotRecoveryState {
    if (params.referenceType !== 'youtube-screenshot' || !params.youtubeId) {
        return {
            canRetryOnCurrentPage: false,
            shouldOfferOpenVideo: false,
        }
    }

    const currentPageYoutubeId = extractYoutubeIdFromUrl(params.currentPageUrl)
    const canRetryOnCurrentPage = currentPageYoutubeId === params.youtubeId

    return {
        canRetryOnCurrentPage,
        shouldOfferOpenVideo: !canRetryOnCurrentPage,
    }
}

export function buildYoutubeVideoUrl(params: {
    youtubeId: string
    startTime?: number
}): string {
    const baseUrl = `https://www.youtube.com/watch?v=${params.youtubeId}`
    if (params.startTime == null || Number.isNaN(params.startTime)) {
        return baseUrl
    }

    return `${baseUrl}&t=${Math.max(0, Math.floor(params.startTime))}`
}

export async function waitForVideoFrameAtTime(params: {
    player: VideoPlayer
    targetTime: number
    timeoutMs?: number
    pollIntervalMs?: number
    timeEpsilonSeconds?: number
    settleDelayMs?: number
}): Promise<void> {
    const timeoutMs = params.timeoutMs ?? 4000
    const pollIntervalMs = params.pollIntervalMs ?? 50
    const timeEpsilonSeconds = params.timeEpsilonSeconds ?? 0.25
    const settleDelayMs = params.settleDelayMs ?? 250
    const deadline = Date.now() + timeoutMs

    while (Date.now() < deadline) {
        const currentTime = params.player.getCurrentTime()
        if (
            currentTime != null &&
            Math.abs(currentTime - params.targetTime) <= timeEpsilonSeconds
        ) {
            await sleep(settleDelayMs)
            return
        }

        await sleep(pollIntervalMs)
    }

    throw new Error('Timed out waiting for video seek to settle')
}

async function sleep(delayMs: number): Promise<void> {
    await new Promise<void>((resolve) => {
        setTimeout(resolve, delayMs)
    })
}
