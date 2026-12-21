import {
    isYoutubeHost,
    collectOrderedNativeVideos,
} from './ordered-native-videos'
import { syncYoutubeSessionPlaybackRate } from './youtube-session-playback-rate'
import type {
    VideoPlayer,
    VideoService as VideoServiceInterface,
    YoutubeIframeApiPlayer,
    YoutubeIframeApiPlayerOptions,
} from '../types'

type YoutubeIframeApiNamespace = {
    Player: new (
        element: HTMLElement,
        options: YoutubeIframeApiPlayerOptions,
    ) => YoutubeIframeApiPlayer
}

type WindowWithYoutubeIframeApi = Window & {
    YT?: Partial<YoutubeIframeApiNamespace>
    onYouTubeIframeAPIReady?: () => void
}

const youtubeIframeApiLoadPromises = new WeakMap<
    Window,
    Promise<YoutubeIframeApiNamespace>
>()

export class VideoService implements VideoServiceInterface {
    private playersCache = new WeakMap<HTMLElement, VideoPlayer>()

    createYoutubeIframeApiPlayer: VideoServiceInterface['createYoutubeIframeApiPlayer'] =
        async ({ element, options, signal }) => {
            const api = await loadYoutubeIframeApi(
                element.ownerDocument.defaultView ?? window,
            )
            signal.throwIfAborted()
            return new api.Player(element, options)
        }

    async findFirstVideoPlayer(): Promise<VideoPlayer | null> {
        const players = await this.findVideoPlayers()
        return players[0] ?? null
    }

    async findVideoPlayers(): Promise<VideoPlayer[]> {
        const players: VideoPlayer[] = []

        for (const video of collectOrderedNativeVideos()) {
            players.push(this.getOrCreateNativeVideoPlayer(video))
        }

        const iframes = document.querySelectorAll('iframe')
        for (const iframe of Array.from(iframes)) {
            if (!iframe.isConnected) {
                continue
            }
            const player = this.tryCreateIframePlayer(iframe)
            if (player) {
                players.push(player)
            }
        }

        return players
    }

    async findNativeVideoPlayerByPosterUrl(
        posterUrl: string,
    ): Promise<VideoPlayer | null> {
        const normalizedPosterUrl = normalizePosterUrl(posterUrl)
        if (!normalizedPosterUrl) {
            return null
        }

        const nativeVideos = document.querySelectorAll('video')
        for (const video of Array.from(nativeVideos)) {
            const candidatePosterUrls = [
                normalizePosterUrl(video.getAttribute('poster')),
                normalizePosterUrl(video.poster),
            ]
            const matched = candidatePosterUrls.some(
                (candidate) => candidate === normalizedPosterUrl,
            )

            if (matched) {
                return this.getOrCreateNativeVideoPlayer(video)
            }
        }
        return null
    }

    private getOrCreateNativeVideoPlayer(video: HTMLVideoElement): VideoPlayer {
        let player = this.playersCache.get(video)
        if (!player) {
            player = new NativeVideoPlayer(video)
            this.playersCache.set(video, player)
        }
        return player
    }

    private tryCreateIframePlayer(
        iframe: HTMLIFrameElement,
    ): VideoPlayer | null {
        try {
            const src = iframe.src
            if (isYoutubeEmbedUrl(src)) {
                let player = this.playersCache.get(iframe)
                if (!player) {
                    player = new YoutubeIframePlayer(iframe)
                    this.playersCache.set(iframe, player)
                } else if (player instanceof YoutubeIframePlayer) {
                    player.resumeMessageDelivery()
                }
                return player
            }
        } catch (e) {
            // Treat errors while inspecting the iframe or creating its player as no match.
        }
        return null
    }
}

function loadYoutubeIframeApi(
    ownerWindow: Window,
): Promise<YoutubeIframeApiNamespace> {
    const apiWindow = ownerWindow as WindowWithYoutubeIframeApi
    if (apiWindow.YT?.Player) {
        return Promise.resolve(apiWindow.YT as YoutubeIframeApiNamespace)
    }
    if ('happyDOM' in ownerWindow) {
        return Promise.reject(
            new Error('YouTube iframe API loading is unavailable in tests'),
        )
    }

    const existingPromise = youtubeIframeApiLoadPromises.get(ownerWindow)
    if (existingPromise) {
        return existingPromise
    }

    const promise = new Promise<YoutubeIframeApiNamespace>(
        (resolve, reject) => {
            const previousReadyCallback = apiWindow.onYouTubeIframeAPIReady

            const doc = ownerWindow.document
            const existingScript = doc.querySelector<HTMLScriptElement>(
                'script[src="https://www.youtube.com/iframe_api"]',
            )
            const script = existingScript ?? doc.createElement('script')
            const cleanup = () => {
                script.removeEventListener('error', onError)
                if (apiWindow.onYouTubeIframeAPIReady === onReady) {
                    apiWindow.onYouTubeIframeAPIReady = previousReadyCallback
                }
            }
            const fail = (error: unknown) => {
                cleanup()
                if (!existingScript) script.remove()
                reject(error)
            }
            const onError = () => {
                fail(new Error('Failed to load YouTube iframe API'))
            }
            const onReady = () => {
                if (apiWindow.YT?.Player) {
                    cleanup()
                    resolve(apiWindow.YT as YoutubeIframeApiNamespace)
                } else {
                    fail(new Error('YouTube iframe API loaded without Player'))
                }
                previousReadyCallback?.()
            }

            apiWindow.onYouTubeIframeAPIReady = onReady
            script.addEventListener('error', onError)
            if (existingScript) return

            script.src = 'https://www.youtube.com/iframe_api'
            script.async = true
            try {
                ;(doc.head ?? doc.body ?? doc.documentElement).appendChild(
                    script,
                )
            } catch (error) {
                fail(error)
            }
        },
    ).catch((error) => {
        youtubeIframeApiLoadPromises.delete(ownerWindow)
        throw error
    })

    youtubeIframeApiLoadPromises.set(ownerWindow, promise)
    return promise
}

function normalizePosterUrl(value: string | null | undefined): string | null {
    if (typeof value !== 'string') {
        return null
    }

    const normalized = value.trim()
    return normalized.length > 0 ? normalized : null
}

function isYoutubeEmbedUrl(src: string): boolean {
    return (
        src.includes('youtube.com/embed/') ||
        src.includes('youtube-nocookie.com/embed/')
    )
}

class NativeVideoPlayer implements VideoPlayer {
    private listeners: { type: string; callback: () => void }[] = []

    constructor(private video: HTMLVideoElement) {}

    isConnected() {
        return this.video.isConnected
    }

    getDuration() {
        return this.video.duration || 0
    }

    getCurrentTime() {
        return this.video.currentTime || 0
    }

    setCurrentTime(time: number) {
        this.video.currentTime = time
    }

    getPlaybackRate() {
        return Number.isFinite(this.video.playbackRate) &&
            this.video.playbackRate > 0
            ? this.video.playbackRate
            : 1
    }

    setPlaybackRate(rate: number) {
        this.video.defaultPlaybackRate = rate
        this.video.playbackRate = rate
        if (isYoutubeHost()) {
            syncYoutubeSessionPlaybackRate(rate)
        }
    }

    setDefaultPlaybackRate(rate: number) {
        this.video.defaultPlaybackRate = rate
    }

    getVideoUrl() {
        if (isYoutubeHost()) {
            const url = new URL(window.location.href)
            const v = url.searchParams.get('v')
            if (v) return `https://www.youtube.com/watch?v=${v}`
        }
        return window.location.href
    }

    getMetadata() {
        let title = document.title
        let channel: string | undefined

        if (isYoutubeHost()) {
            const titleEl = document.querySelector(
                'h1.ytd-video-primary-info-renderer',
            )
            if (titleEl) title = (titleEl as HTMLElement).innerText

            const channelEl = document.querySelector('#owner-name a')
            if (channelEl) channel = (channelEl as HTMLElement).innerText
        }

        return { title, channel }
    }

    onLoadedMetadata(callback: () => void) {
        if (this.video.readyState >= 1) {
            callback()
        }
        this.video.addEventListener('loadedmetadata', callback)
        this.listeners.push({ type: 'loadedmetadata', callback })
    }

    onDurationChange(callback: () => void) {
        if (this.video.duration && !isNaN(this.video.duration)) {
            callback()
        }
        this.video.addEventListener('durationchange', callback)
        this.listeners.push({ type: 'durationchange', callback })
    }

    onTimeUpdate(callback: () => void) {
        this.video.addEventListener('timeupdate', callback)
        this.listeners.push({ type: 'timeupdate', callback })
    }

    onRateChange(callback: () => void) {
        this.video.addEventListener('ratechange', callback)
        this.listeners.push({ type: 'ratechange', callback })
    }

    removeListeners() {
        for (const { type, callback } of this.listeners) {
            this.video.removeEventListener(type, callback)
        }
        this.listeners = []
    }

    async getScreenshot() {
        try {
            const canvas = document.createElement('canvas')
            canvas.width = this.video.videoWidth || this.video.offsetWidth
            canvas.height = this.video.videoHeight || this.video.offsetHeight
            const ctx = canvas.getContext('2d')
            if (!ctx) return null
            ctx.drawImage(this.video, 0, 0, canvas.width, canvas.height)
            const dataUrl = canvas.toDataURL('image/jpeg')
            const matches = dataUrl.match(/^data:([^;]+);base64,(.+)$/)
            if (!matches) return null
            return { mimeType: matches[1], base64: matches[2] }
        } catch (e) {
            console.error('Failed to take video screenshot', e)
            return null
        }
    }
}

class YoutubeIframePlayer implements VideoPlayer {
    private ready = false
    private currentTime = 0
    private duration = 0
    private playbackRate = 1
    private lastReportedDuration = 0
    private videoData: { title?: string; author?: string } = {}
    private iframeApiPlayer: YoutubeIframeApiPlayer | null = null
    private timeUpdateListeners: (() => void)[] = []
    private loadedMetadataListeners: (() => void)[] = []
    private durationChangeListeners: (() => void)[] = []
    private rateChangeListeners: (() => void)[] = []
    private intervalId?: ReturnType<typeof setInterval>
    private messageListener?: (event: MessageEvent) => void
    private wantsMessages = true
    private pendingCommands: { func: string; args: unknown[] }[] = []

    constructor(private iframe: HTMLIFrameElement) {
        this.init()
    }

    isConnected() {
        return this.iframe.isConnected
    }

    private async init() {
        let srcChanged = false
        try {
            const url = new URL(this.iframe.src)
            if (url.searchParams.get('enablejsapi') !== '1') {
                url.searchParams.set('enablejsapi', '1')
                srcChanged = true
            }
            if (!url.searchParams.has('origin')) {
                url.searchParams.set('origin', window.location.origin)
                srcChanged = true
            }
            if (srcChanged) {
                this.iframe.src = url.toString()
            }
        } catch (e) {
            return
        }

        if (srcChanged) {
            await new Promise((resolve) => {
                const timeout = setTimeout(resolve, 2000)
                this.iframe.addEventListener(
                    'load',
                    () => {
                        clearTimeout(timeout)
                        resolve(null)
                    },
                    { once: true },
                )
            })
        }

        this.messageListener = (event: MessageEvent) => {
            if (event.source !== this.iframe.contentWindow) {
                return
            }

            let data: {
                event: string
                info?: {
                    currentTime?: number
                    duration?: number
                    playbackRate?: number
                    videoData?: {
                        title?: string
                        author?: string
                    }
                }
            }
            try {
                data = JSON.parse(event.data)
            } catch (e) {
                return
            }

            if (data.event === 'onReady') {
                this.ready = true
                this.checkDuration()
                this.flushPendingCommands()
            } else if (data.event === 'infoDelivery') {
                if (data.info) {
                    if (data.info.currentTime != null) {
                        this.currentTime = data.info.currentTime
                    }
                    if (data.info.duration != null) {
                        this.duration = data.info.duration
                        this.notifyDurationChange()
                        this.checkDuration()
                    }
                    if (data.info.playbackRate != null) {
                        this.updatePlaybackRateFromPlayer(
                            data.info.playbackRate,
                        )
                    }
                    if (data.info.videoData != null) {
                        this.videoData = {
                            title: data.info.videoData.title,
                            author: data.info.videoData.author,
                        }
                    }
                }
            } else if (data.event === 'initialDelivery') {
                if (data.info) {
                    if (data.info.duration != null) {
                        this.duration = data.info.duration
                        this.notifyDurationChange()
                        this.checkDuration()
                    }
                    if (data.info.playbackRate != null) {
                        this.updatePlaybackRateFromPlayer(
                            data.info.playbackRate,
                        )
                    }
                    if (data.info.videoData != null) {
                        this.videoData = {
                            title: data.info.videoData.title,
                            author: data.info.videoData.author,
                        }
                    }
                }
            }
        }

        if (this.wantsMessages) this.attachMessageListener()

        void this.initializeIframeApiPlayer()
    }

    resumeMessageDelivery() {
        if (this.wantsMessages) return
        this.wantsMessages = true
        this.attachMessageListener()
    }

    private attachMessageListener() {
        if (!this.messageListener) return
        window.addEventListener('message', this.messageListener)

        this.iframe.contentWindow?.postMessage(
            JSON.stringify({ event: 'listening' }),
            '*',
        )
    }

    private async initializeIframeApiPlayer() {
        const ownerWindow = this.iframe.ownerDocument.defaultView ?? window
        try {
            const api = await loadYoutubeIframeApi(ownerWindow)
            if (this.iframeApiPlayer) {
                return
            }

            this.iframeApiPlayer = new api.Player(this.iframe, {
                events: {
                    onReady: () => {
                        this.ready = true
                        this.updateFromIframeApi()
                        this.checkDuration()
                        this.flushPendingCommands()
                    },
                    onStateChange: () => {
                        this.updateFromIframeApi()
                    },
                    onPlaybackRateChange: () => {
                        this.updateFromIframeApi()
                    },
                },
            })
        } catch {
            // Keep the direct postMessage implementation as a fallback for
            // contexts where the iframe API is blocked or unavailable.
        }
    }

    private updateFromIframeApi() {
        const player = this.iframeApiPlayer
        if (!player) {
            return
        }

        const duration = player.getDuration?.()
        if (duration != null && !isNaN(duration) && duration > 0) {
            this.duration = duration
            this.notifyDurationChange()
            this.checkDuration()
        }

        const currentTime = player.getCurrentTime?.()
        if (currentTime != null && !isNaN(currentTime)) {
            this.currentTime = currentTime
        }

        const playbackRate = player.getPlaybackRate?.()
        if (playbackRate != null && !isNaN(playbackRate)) {
            this.updatePlaybackRateFromPlayer(playbackRate)
        }

        const videoData = player.getVideoData?.()
        if (videoData) {
            this.videoData = {
                title: videoData.title,
                author: videoData.author,
            }
        }
    }

    private updatePlaybackRateFromPlayer(playbackRate: number) {
        if (!Number.isFinite(playbackRate) || playbackRate <= 0) {
            return
        }
        if (this.playbackRate === playbackRate) {
            return
        }
        this.playbackRate = playbackRate
        for (const cb of this.rateChangeListeners) {
            cb()
        }
    }

    private checkDuration() {
        if (this.duration && !isNaN(this.duration) && this.duration > 0) {
            const listeners = [...this.loadedMetadataListeners]
            this.loadedMetadataListeners = []
            for (const cb of listeners) {
                cb()
            }
        }
    }

    private notifyDurationChange() {
        if (
            !this.duration ||
            isNaN(this.duration) ||
            this.duration <= 0 ||
            this.duration === this.lastReportedDuration
        ) {
            return
        }

        this.lastReportedDuration = this.duration
        for (const cb of this.durationChangeListeners) {
            cb()
        }
    }

    getDuration() {
        this.updateFromIframeApi()
        return this.duration
    }

    getCurrentTime() {
        this.updateFromIframeApi()
        return this.currentTime
    }

    setCurrentTime(time: number, options?: { preservePlayback?: boolean }) {
        this.currentTime = time
        if (this.ready && this.iframeApiPlayer?.seekTo) {
            this.iframeApiPlayer.seekTo(time, true)
            if (!options?.preservePlayback) this.iframeApiPlayer.playVideo()
            return
        }
        this.sendCommand('seekTo', [time, true])
        if (!options?.preservePlayback) this.sendCommand('playVideo', [])
    }

    getPlaybackRate() {
        this.updateFromIframeApi()
        return this.playbackRate
    }

    setPlaybackRate(rate: number) {
        this.playbackRate = rate
        this.iframeApiPlayer?.setPlaybackRate?.(rate)
        this.sendCommand('setPlaybackRate', [rate])
    }

    private sendCommand(func: string, args: unknown[]) {
        this.postCommand(func, args)

        if (!this.ready) {
            this.pendingCommands.push({ func, args })
        }
    }

    private flushPendingCommands() {
        const commands = this.pendingCommands
        this.pendingCommands = []
        for (const command of commands) {
            this.postCommand(command.func, command.args)
        }
    }

    private postCommand(func: string, args: unknown[]) {
        this.iframe.contentWindow?.postMessage(
            JSON.stringify({
                event: 'command',
                func,
                args,
            }),
            '*',
        )
    }

    getVideoUrl() {
        const src = this.iframe.src
        const match = src.match(/\/embed\/([^/?]+)/)
        if (match) {
            return `https://www.youtube.com/watch?v=${match[1]}`
        }
        return src
    }

    getMetadata() {
        this.updateFromIframeApi()
        return {
            title: this.videoData.title || 'YouTube Video',
            channel: this.videoData.author,
        }
    }

    onLoadedMetadata(callback: () => void) {
        if (this.duration > 0) {
            callback()
        } else {
            this.loadedMetadataListeners.push(callback)
        }
    }

    onDurationChange(callback: () => void) {
        this.durationChangeListeners.push(callback)
        if (this.duration > 0) {
            callback()
        }
    }

    onTimeUpdate(callback: () => void) {
        this.timeUpdateListeners.push(callback)
        if (!this.intervalId) {
            this.intervalId = setInterval(() => {
                this.updateFromIframeApi()
                for (const cb of this.timeUpdateListeners) {
                    cb()
                }
            }, 1000)
        }
    }

    onRateChange(callback: () => void) {
        this.rateChangeListeners.push(callback)
    }

    removeListeners() {
        this.wantsMessages = false
        if (this.intervalId) {
            clearInterval(this.intervalId)
            this.intervalId = undefined
        }
        if (this.messageListener) {
            window.removeEventListener('message', this.messageListener)
        }
        this.timeUpdateListeners = []
        this.loadedMetadataListeners = []
        this.durationChangeListeners = []
        this.rateChangeListeners = []
    }

    async getScreenshot() {
        return null
    }
}
