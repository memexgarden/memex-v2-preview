import { attachUiStylesToShadowRoot } from '@/features/ui-theme/shadow-root-styles'
import { toastManager } from '@/features/core/ui/coss/toast'
import { useEffect } from 'react'
import { ICON_EXT_PATH_REGISTRY } from '@/features/icons/constants'
import { getMemexUrl } from '@/utils/memex-url-utils'
import { useUIContext } from '@/ui-scripts/context-provider'
import type { InstagramBackgroundRemoteInterface } from '../../background/types'
import type { WebExtensionServiceInterface } from '@/features/web-extension-api/services'
import { resolveVideoOverlayHost } from './video-overlay-host'

const CONTROLLER_ATTRIBUTE = 'data-memex-instagram-video-progress-controller'
const MIN_VIDEO_WIDTH_PX = 220
const MIN_VIDEO_HEIGHT_PX = 180
const CONTROLLER_HEIGHT_PX = 38
const CONTROLLER_MARGIN_PX = 10
const MIN_CONTROLLER_WIDTH_PX = 300
const MAX_CONTROLLER_WIDTH_PX = 640
const MIN_PLAYBACK_RATE = 0.5
const MAX_PLAYBACK_RATE = 4
const PLAYBACK_RATE_STEP = 0.25
const FLYOUT_CLOSE_DELAY_MS = 500
const SCROLL_HIDE_DELAY_MS = 220

export const InstagramVideoProgressController = () => {
    const { bgModules, services } = useUIContext()

    // Effect: video controllers injected into the Instagram page, with their observers and listeners, held while mounted.
    useEffect(() => {
        if (!isInstagramLocation()) {
            return undefined
        }

        const manager = new InstagramVideoProgressControllerManager(
            bgModules.instagram,
            services.webExtension,
            (error) => {
                bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'instagram:save-video-muted-preference',
                        errorClass: 'yellow',
                    },
                })
                toastManager.add({
                    title: 'Could not save your Instagram mute preference',
                    type: 'error',
                })
            },
        )
        manager.start()

        return () => manager.dispose()
    }, [bgModules.errorHandling, bgModules.instagram, services.webExtension])

    return null
}

function isInstagramLocation(location: Location = window.location): boolean {
    const hostname = location.hostname.toLowerCase()
    return hostname === 'instagram.com' || hostname.endsWith('.instagram.com')
}

class InstagramVideoProgressControllerManager {
    private controllers = new Map<HTMLVideoElement, VideoProgressController>()
    private observer: MutationObserver | null = null
    private scheduledSync: number | null = null
    private scrollEndTimeout: number | null = null
    private isScrolling = false
    private mutedPreference: boolean | null = null
    private mutedPreferenceSave = Promise.resolve()
    private lastPointerPosition: { clientX: number; clientY: number } | null =
        null

    constructor(
        private readonly preferences: Pick<
            InstagramBackgroundRemoteInterface,
            'getVideoMutedPreference' | 'setVideoMutedPreference'
        >,
        private readonly webExtension: WebExtensionServiceInterface,
        private readonly onPreferenceSaveError: (error: unknown) => void,
    ) {}

    private readonly setMutedPreference = (muted: boolean) => {
        this.mutedPreference = muted
        this.mutedPreferenceSave = this.mutedPreferenceSave
            .then(() => this.preferences.setVideoMutedPreference(muted))
            .catch(this.onPreferenceSaveError)

        for (const controller of this.controllers.values()) {
            controller.applyMutedPreference(muted)
        }
    }

    private readonly syncVideos = () => {
        this.scheduledSync = null

        const videos = Array.from(document.querySelectorAll('video'))

        for (const [video, controller] of this.controllers.entries()) {
            if (!document.body?.contains(video)) {
                controller.dispose()
                this.controllers.delete(video)
            }
        }

        for (const video of videos) {
            if (!this.controllers.has(video)) {
                const controller = new VideoProgressController(video, {
                    getMutedPreference: () => this.mutedPreference,
                    onMutedPreferenceChange: this.setMutedPreference,
                    resolveExtensionUrl: (path) =>
                        this.webExtension.getRuntimeUrl(path),
                })
                this.controllers.set(video, controller)
            } else if (this.mutedPreference != null) {
                this.controllers
                    .get(video)
                    ?.applyMutedPreference(this.mutedPreference)
            }
        }

        this.updateControllersForPointerPosition()
    }

    private readonly scheduleSyncVideos = () => {
        if (this.scheduledSync != null) {
            return
        }

        this.scheduledSync = window.requestAnimationFrame(this.syncVideos)
    }

    private readonly handleScroll = () => {
        this.isScrolling = true
        for (const controller of this.controllers.values()) {
            controller.setHovered(false)
        }

        if (this.scrollEndTimeout != null) {
            window.clearTimeout(this.scrollEndTimeout)
        }

        this.scrollEndTimeout = window.setTimeout(() => {
            this.scrollEndTimeout = null
            this.isScrolling = false
            this.updateControllersForPointerPosition()
        }, SCROLL_HIDE_DELAY_MS)
    }

    private readonly updateControllerPositions = () => {
        this.updateControllersForPointerPosition()
    }

    private readonly updatePointerPosition = (event: PointerEvent) => {
        this.lastPointerPosition = {
            clientX: event.clientX,
            clientY: event.clientY,
        }
        this.updateControllersForPointerPosition()
    }

    private readonly clearPointerPosition = () => {
        this.lastPointerPosition = null

        for (const controller of this.controllers.values()) {
            controller.setHovered(false)
        }
    }

    private updateControllersForPointerPosition() {
        if (this.isScrolling) {
            for (const controller of this.controllers.values()) {
                controller.setHovered(false)
            }
            return
        }

        if (this.lastPointerPosition == null) {
            for (const controller of this.controllers.values()) {
                controller.updatePosition()
            }
            return
        }

        const { clientX, clientY } = this.lastPointerPosition
        for (const controller of this.controllers.values()) {
            controller.updateHover(clientX, clientY)
        }
    }

    start() {
        void this.preferences
            .getVideoMutedPreference()
            .then((muted) => {
                if (this.mutedPreference != null) {
                    return
                }
                this.mutedPreference = muted
                if (muted != null) {
                    for (const controller of this.controllers.values()) {
                        controller.applyMutedPreference(muted)
                    }
                }
            })
            .catch(() => {})
        this.syncVideos()

        this.observer = new MutationObserver((mutations) => {
            const shouldSync = mutations.some((mutation) =>
                Array.from(mutation.addedNodes)
                    .concat(Array.from(mutation.removedNodes))
                    .some((node) => nodeContainsVideo(node)),
            )

            if (shouldSync) {
                this.scheduleSyncVideos()
            }
        })

        if (document.body) {
            this.observer.observe(document.body, {
                childList: true,
                subtree: true,
            })
        }

        window.addEventListener('scroll', this.handleScroll, {
            passive: true,
        })
        window.addEventListener('resize', this.updateControllerPositions, {
            passive: true,
        })
        window.addEventListener('pointermove', this.updatePointerPosition, {
            passive: true,
        })
        window.addEventListener('blur', this.clearPointerPosition)
        document.addEventListener('mouseleave', this.clearPointerPosition)
    }

    dispose() {
        if (this.scheduledSync != null) {
            window.cancelAnimationFrame(this.scheduledSync)
            this.scheduledSync = null
        }
        if (this.scrollEndTimeout != null) {
            window.clearTimeout(this.scrollEndTimeout)
            this.scrollEndTimeout = null
        }

        this.observer?.disconnect()
        this.observer = null

        window.removeEventListener('scroll', this.handleScroll)
        window.removeEventListener('resize', this.updateControllerPositions)
        window.removeEventListener('pointermove', this.updatePointerPosition)
        window.removeEventListener('blur', this.clearPointerPosition)
        document.removeEventListener('mouseleave', this.clearPointerPosition)

        for (const controller of this.controllers.values()) {
            controller.dispose()
        }
        this.controllers.clear()
    }
}

function nodeContainsVideo(node: Node): boolean {
    if (node instanceof HTMLVideoElement) {
        return true
    }

    return node instanceof HTMLElement && node.querySelector('video') != null
}

const positionedHosts = new WeakMap<
    HTMLElement,
    { controllers: number; restore(): void }
>()

function retainPositionedHost(host: HTMLElement): () => void {
    let positioning = positionedHosts.get(host)
    if (!positioning) {
        const style = window.getComputedStyle(host)
        const overrides = [
            ...(style.position === 'static' ? [['position', 'relative']] : []),
            ...(style.zIndex === 'auto' ? [['z-index', '1']] : []),
            ['isolation', 'isolate'],
        ]
        const originalStyles = overrides.map(([property, value]) => ({
            property,
            value,
            originalValue: host.style.getPropertyValue(property),
            originalPriority: host.style.getPropertyPriority(property),
        }))
        for (const { property, value } of originalStyles) {
            host.style.setProperty(property, value)
        }
        positioning = {
            controllers: 0,
            restore() {
                for (const style of originalStyles) {
                    if (
                        host.style.getPropertyValue(style.property) ===
                            style.value &&
                        host.style.getPropertyPriority(style.property) === ''
                    ) {
                        host.style.setProperty(
                            style.property,
                            style.originalValue,
                            style.originalPriority,
                        )
                    }
                }
            },
        }
        positionedHosts.set(host, positioning)
    }
    const entry = positioning
    entry.controllers += 1
    return () => {
        entry.controllers -= 1
        if (entry.controllers === 0) {
            entry.restore()
            positionedHosts.delete(host)
        }
    }
}

class VideoProgressController {
    private readonly root = document.createElement('div')
    private readonly host: HTMLElement
    private readonly releasePositionedHost: () => void
    private readonly memexMark = document.createElement('button')
    private readonly memexIcon = document.createElement('img')
    private readonly rangeInput = document.createElement('input')
    private readonly timeLabel = document.createElement('span')
    private readonly speedControl = document.createElement('div')
    private readonly speedButton = document.createElement('button')
    private readonly speedPanel = document.createElement('div')
    private readonly speedInput = document.createElement('input')
    private readonly speedLabel = document.createElement('span')
    private readonly volumeControl = document.createElement('div')
    private readonly volumeButton = document.createElement('button')
    private readonly volumeIcon = document.createElement('span')
    private readonly volumePanel = document.createElement('div')
    private readonly volumeInput = document.createElement('input')
    private readonly muteButton = document.createElement('button')
    private isSeeking = false
    private isHovered = false
    private speedPanelCloseTimeout: number | null = null
    private volumePanelCloseTimeout: number | null = null

    private readonly stopInstagramInteraction = (event: Event) => {
        event.stopPropagation()
    }

    private readonly preventInstagramDrag = (event: Event) => {
        event.preventDefault()
        event.stopPropagation()
    }

    private readonly handleRangeInput = (event: Event) => {
        event.stopPropagation()

        const duration = getFiniteDuration(this.video)
        if (duration == null) {
            return
        }

        this.isSeeking = true
        const nextTime = clamp(Number(this.rangeInput.value), 0, duration)
        this.video.currentTime = nextTime
        this.updateDisplay()
    }

    private readonly handleSeekStart = (event: Event) => {
        event.stopPropagation()
        this.isSeeking = true
    }

    private readonly handleSeekEnd = () => {
        this.isSeeking = false
        this.updateDisplay()
    }

    private readonly showSpeedPanel = () => {
        this.hideVolumePanel()
        this.cancelSpeedPanelClose()
        this.speedPanel.style.display = 'flex'
    }

    private readonly scheduleSpeedPanelClose = () => {
        this.cancelSpeedPanelClose()
        this.speedPanelCloseTimeout = window.setTimeout(() => {
            this.hideSpeedPanel()
        }, FLYOUT_CLOSE_DELAY_MS)
    }

    private readonly hideSpeedPanel = () => {
        this.cancelSpeedPanelClose()
        this.speedPanel.style.display = 'none'
    }

    private readonly showVolumePanel = () => {
        this.hideSpeedPanel()
        this.cancelVolumePanelClose()
        this.volumePanel.style.display = 'flex'
    }

    private readonly scheduleVolumePanelClose = () => {
        this.cancelVolumePanelClose()
        this.volumePanelCloseTimeout = window.setTimeout(() => {
            this.hideVolumePanel()
        }, FLYOUT_CLOSE_DELAY_MS)
    }

    private readonly hideVolumePanel = () => {
        this.cancelVolumePanelClose()
        this.volumePanel.style.display = 'none'
    }

    private readonly handleSpeedInput = (event: Event) => {
        event.stopPropagation()

        const playbackRate = clamp(
            Number(this.speedInput.value),
            MIN_PLAYBACK_RATE,
            MAX_PLAYBACK_RATE,
        )
        this.video.playbackRate = playbackRate
        this.updateSpeedDisplay(playbackRate)
    }

    private readonly handleVolumeInput = (event: Event) => {
        event.stopPropagation()

        const volume = clamp(Number(this.volumeInput.value), 0, 1)
        this.video.volume = volume
        this.updateVolumeDisplay()
    }

    private readonly handleMuteToggle = (event: MouseEvent) => {
        event.preventDefault()
        event.stopPropagation()

        this.deps.onMutedPreferenceChange(!this.video.muted)
    }

    private readonly handleOpenDashboard = (event: MouseEvent) => {
        event.preventDefault()
        event.stopPropagation()

        const dashboardUrl = getMemexUrl('/dashboard')
        window.open(dashboardUrl, '_blank', 'noopener,noreferrer')
    }

    private readonly handleVideoVolumeChange = () => {
        if (this.enforceMutedPreference()) {
            return
        }

        this.updateDisplay()
    }

    private readonly updateDisplay = () => {
        this.enforceMutedPreference()

        const duration = getFiniteDuration(this.video)
        const currentTime = Number.isFinite(this.video.currentTime)
            ? this.video.currentTime
            : 0

        this.rangeInput.disabled = duration == null
        this.rangeInput.max = duration == null ? '0' : String(duration)

        if (!this.isSeeking) {
            this.rangeInput.value =
                duration == null ? '0' : String(clamp(currentTime, 0, duration))
        }

        this.timeLabel.textContent =
            duration == null
                ? formatTime(currentTime)
                : `${formatTime(currentTime)} / ${formatTime(duration)}`

        this.updateSpeedDisplay(getPlaybackRate(this.video))
        this.updateVolumeDisplay()
        this.updatePosition()
    }

    constructor(
        private readonly video: HTMLVideoElement,
        private readonly deps: {
            getMutedPreference(): boolean | null
            onMutedPreferenceChange(muted: boolean): void
            resolveExtensionUrl(path: string): string
        },
    ) {
        this.host = resolveVideoOverlayHost(video)
        this.releasePositionedHost = retainPositionedHost(this.host)

        this.root.setAttribute(CONTROLLER_ATTRIBUTE, 'true')
        this.root.className =
            'pointer-events-auto absolute z-2147483647 box-border flex items-center gap-2 border bg-background px-2.5 py-1.5 text-foreground'
        this.root.style.display = 'none'
        this.root.style.height = `${CONTROLLER_HEIGHT_PX}px`

        this.memexMark.type = 'button'
        this.memexMark.setAttribute('aria-label', 'Open Memex dashboard')
        this.memexMark.className =
            'flex size-6 flex-none cursor-pointer items-center justify-center bg-transparent p-0 text-foreground select-none'
        this.memexIcon.src = resolveIconUrl(
            ICON_EXT_PATH_REGISTRY.memexIconOnly,
            this.deps.resolveExtensionUrl,
        )
        this.memexIcon.alt = ''
        this.memexIcon.draggable = false
        this.memexIcon.className = 'pointer-events-none block size-4'
        this.memexMark.append(this.memexIcon)

        this.rangeInput.type = 'range'
        this.rangeInput.min = '0'
        this.rangeInput.step = '0.01'
        this.rangeInput.className =
            'm-0 h-5 min-w-0 flex-auto cursor-pointer accent-primary'

        this.timeLabel.className =
            'min-w-18 flex-none text-right whitespace-nowrap text-muted-foreground select-none'

        this.configureSpeedControl()
        this.configureVolumeControl()

        this.root.append(
            this.memexMark,
            this.rangeInput,
            this.timeLabel,
            this.speedControl,
            this.volumeControl,
        )
        const shadowHost = document.createElement('div')
        shadowHost.style.display = 'contents'
        const shadowRoot = shadowHost.attachShadow({ mode: 'open' })
        attachUiStylesToShadowRoot(shadowRoot)
        shadowRoot.append(this.root)
        this.host.appendChild(shadowHost)

        const mutedPreference = this.deps.getMutedPreference()
        if (mutedPreference != null) {
            this.applyMutedPreference(mutedPreference)
        }

        this.root.addEventListener('click', this.stopInstagramInteraction)
        this.root.addEventListener('dblclick', this.stopInstagramInteraction)
        this.root.addEventListener('pointerdown', this.stopInstagramInteraction)
        this.root.addEventListener('dragstart', this.preventInstagramDrag)
        this.memexMark.addEventListener('click', this.handleOpenDashboard)
        this.rangeInput.addEventListener('pointerdown', this.handleSeekStart)
        this.rangeInput.addEventListener('input', this.handleRangeInput)
        this.rangeInput.addEventListener('change', this.handleSeekEnd)
        this.speedButton.addEventListener('mouseenter', this.showSpeedPanel)
        this.speedButton.addEventListener(
            'mouseleave',
            this.scheduleSpeedPanelClose,
        )
        this.speedPanel.addEventListener('mouseenter', this.showSpeedPanel)
        this.speedPanel.addEventListener('mouseleave', this.hideSpeedPanel)
        this.speedInput.addEventListener('pointerdown', this.handleSeekStart)
        this.speedInput.addEventListener('input', this.handleSpeedInput)
        this.volumeButton.addEventListener('mouseenter', this.showVolumePanel)
        this.volumeButton.addEventListener(
            'mouseleave',
            this.scheduleVolumePanelClose,
        )
        this.volumeButton.addEventListener('click', this.handleMuteToggle)
        this.volumePanel.addEventListener('mouseenter', this.showVolumePanel)
        this.volumePanel.addEventListener('mouseleave', this.hideVolumePanel)
        this.volumeInput.addEventListener('pointerdown', this.handleSeekStart)
        this.volumeInput.addEventListener('input', this.handleVolumeInput)
        this.muteButton.addEventListener('click', this.handleMuteToggle)
        window.addEventListener('pointerup', this.handleSeekEnd, true)

        this.video.addEventListener('loadedmetadata', this.updateDisplay)
        this.video.addEventListener('durationchange', this.updateDisplay)
        this.video.addEventListener('timeupdate', this.updateDisplay)
        this.video.addEventListener(
            'volumechange',
            this.handleVideoVolumeChange,
        )
        this.video.addEventListener('emptied', this.updateDisplay)
        this.video.addEventListener('ratechange', this.updateDisplay)

        this.updateDisplay()
    }

    applyMutedPreference(muted: boolean) {
        this.video.muted = muted
        this.updateVolumeDisplay()
    }

    setHovered(isHovered: boolean) {
        this.isHovered = isHovered
        this.updatePosition()
    }

    updateHover(clientX: number, clientY: number) {
        const videoRect = this.video.getBoundingClientRect()
        const rootRect = this.root.getBoundingClientRect()
        const isOverController =
            this.root.style.display !== 'none' &&
            rectContainsPoint(rootRect, clientX, clientY)

        this.setHovered(
            rectContainsPoint(videoRect, clientX, clientY) || isOverController,
        )
    }

    updatePosition() {
        const videoRect = this.video.getBoundingClientRect()
        if (!this.isHovered || !shouldShowController(videoRect)) {
            this.root.style.display = 'none'
            this.hideSpeedPanel()
            this.hideVolumePanel()
            return
        }

        const hostRect = this.host.getBoundingClientRect()
        const availableWidth = Math.max(
            MIN_CONTROLLER_WIDTH_PX,
            hostRect.width - CONTROLLER_MARGIN_PX * 2,
        )
        const width = Math.min(
            Math.max(
                videoRect.width - CONTROLLER_MARGIN_PX * 2,
                MIN_CONTROLLER_WIDTH_PX,
            ),
            MAX_CONTROLLER_WIDTH_PX,
            availableWidth,
        )
        const videoLeftInHost = videoRect.left - hostRect.left
        const videoBottomInHost = videoRect.bottom - hostRect.top
        const left = clamp(
            videoLeftInHost + (videoRect.width - width) / 2,
            CONTROLLER_MARGIN_PX,
            hostRect.width - width - CONTROLLER_MARGIN_PX,
        )
        const top = clamp(
            videoBottomInHost - CONTROLLER_HEIGHT_PX - CONTROLLER_MARGIN_PX,
            CONTROLLER_MARGIN_PX,
            hostRect.height - CONTROLLER_HEIGHT_PX - CONTROLLER_MARGIN_PX,
        )

        this.root.style.display = 'flex'
        this.root.style.left = `${left}px`
        this.root.style.top = `${top}px`
        this.root.style.width = `${width}px`
    }

    dispose() {
        this.cancelSpeedPanelClose()
        this.cancelVolumePanelClose()

        this.root.removeEventListener('click', this.stopInstagramInteraction)
        this.root.removeEventListener('dblclick', this.stopInstagramInteraction)
        this.root.removeEventListener(
            'pointerdown',
            this.stopInstagramInteraction,
        )
        this.root.removeEventListener('dragstart', this.preventInstagramDrag)
        this.memexMark.removeEventListener('click', this.handleOpenDashboard)
        this.rangeInput.removeEventListener('pointerdown', this.handleSeekStart)
        this.rangeInput.removeEventListener('input', this.handleRangeInput)
        this.rangeInput.removeEventListener('change', this.handleSeekEnd)
        this.speedButton.removeEventListener('mouseenter', this.showSpeedPanel)
        this.speedButton.removeEventListener(
            'mouseleave',
            this.scheduleSpeedPanelClose,
        )
        this.speedPanel.removeEventListener('mouseenter', this.showSpeedPanel)
        this.speedPanel.removeEventListener('mouseleave', this.hideSpeedPanel)
        this.speedInput.removeEventListener('pointerdown', this.handleSeekStart)
        this.speedInput.removeEventListener('input', this.handleSpeedInput)
        this.volumeButton.removeEventListener(
            'mouseenter',
            this.showVolumePanel,
        )
        this.volumeButton.removeEventListener(
            'mouseleave',
            this.scheduleVolumePanelClose,
        )
        this.volumeButton.removeEventListener('click', this.handleMuteToggle)
        this.volumePanel.removeEventListener('mouseenter', this.showVolumePanel)
        this.volumePanel.removeEventListener('mouseleave', this.hideVolumePanel)
        this.volumeInput.removeEventListener(
            'pointerdown',
            this.handleSeekStart,
        )
        this.volumeInput.removeEventListener('input', this.handleVolumeInput)
        this.muteButton.removeEventListener('click', this.handleMuteToggle)
        window.removeEventListener('pointerup', this.handleSeekEnd, true)

        this.video.removeEventListener('loadedmetadata', this.updateDisplay)
        this.video.removeEventListener('durationchange', this.updateDisplay)
        this.video.removeEventListener('timeupdate', this.updateDisplay)
        this.video.removeEventListener(
            'volumechange',
            this.handleVideoVolumeChange,
        )
        this.video.removeEventListener('emptied', this.updateDisplay)
        this.video.removeEventListener('ratechange', this.updateDisplay)

        const shadowRoot = this.root.getRootNode()
        this.root.remove()
        if (shadowRoot instanceof ShadowRoot) shadowRoot.host.remove()
        this.releasePositionedHost()
    }

    private configureSpeedControl() {
        this.speedControl.className = 'relative flex flex-none items-center'

        this.speedButton.type = 'button'
        this.speedButton.className =
            'inline-flex items-center justify-center h-6 px-1 text-foreground bg-transparent cursor-pointer'

        this.speedPanel.className =
            'absolute right-0 bottom-8 box-border flex w-40 flex-col gap-2 border bg-background p-2.5 text-foreground'
        this.speedPanel.style.display = 'none'

        this.speedInput.type = 'range'
        this.speedInput.min = String(MIN_PLAYBACK_RATE)
        this.speedInput.max = String(MAX_PLAYBACK_RATE)
        this.speedInput.step = String(PLAYBACK_RATE_STEP)
        this.speedInput.className = 'w-full m-0 accent-primary cursor-pointer'

        this.speedLabel.className =
            'text-center text-muted-foreground select-none'

        this.speedPanel.append(this.speedInput, this.speedLabel)
        this.speedControl.append(this.speedButton, this.speedPanel)
    }

    private configureVolumeControl() {
        this.volumeControl.className = 'relative flex flex-none items-center'

        this.volumeButton.type = 'button'
        this.volumeButton.setAttribute('aria-label', 'Video volume')
        this.volumeButton.className =
            'inline-flex items-center justify-center size-6 text-foreground bg-transparent cursor-pointer'
        this.volumeIcon.setAttribute('aria-hidden', 'true')
        this.volumeIcon.className =
            'pointer-events-none block size-4 bg-foreground mask-contain mask-center mask-no-repeat'
        this.volumeButton.append(this.volumeIcon)

        this.volumePanel.className =
            'absolute right-0 bottom-8 box-border flex w-18 flex-col gap-2 border bg-background p-2.5 text-foreground'
        this.volumePanel.style.display = 'none'

        this.volumeInput.type = 'range'
        this.volumeInput.min = '0'
        this.volumeInput.max = '1'
        this.volumeInput.step = '0.01'
        this.volumeInput.className =
            'm-0 h-28 w-6 cursor-pointer self-center accent-primary'
        this.volumeInput.style.writingMode = 'vertical-lr'
        this.volumeInput.style.direction = 'rtl'

        this.muteButton.type = 'button'
        this.muteButton.className =
            'h-6 w-full cursor-pointer border bg-background px-1.5 py-0 text-foreground'

        this.volumePanel.append(this.volumeInput, this.muteButton)
        this.volumeControl.append(this.volumeButton, this.volumePanel)
    }

    private updateSpeedDisplay(playbackRate: number) {
        const formattedRate = formatPlaybackRate(playbackRate)

        this.speedButton.textContent = `${formattedRate}x`
        this.speedButton.setAttribute(
            'aria-label',
            `Playback speed ${formattedRate}x`,
        )
        this.speedInput.value = String(playbackRate)
        this.speedLabel.textContent = `${formattedRate}x`
    }

    private updateVolumeDisplay() {
        const volume = getVolume(this.video)
        const isMuted = this.video.muted

        this.volumeInput.value = String(volume)
        const speakerIconUrl = resolveIconUrl(
            isMuted
                ? '/public/files/icons/speakerOff.svg'
                : '/public/files/icons/speakerOn.svg',
            this.deps.resolveExtensionUrl,
        )
        this.volumeIcon.style.maskImage = `url("${speakerIconUrl}")`
        this.volumeIcon.style.webkitMaskImage = `url("${speakerIconUrl}")`
        this.volumeButton.setAttribute(
            'aria-label',
            isMuted
                ? 'Video muted'
                : `Video volume ${Math.round(volume * 100)}%`,
        )
        this.muteButton.textContent = isMuted ? 'Unmute' : 'Mute'
        this.muteButton.setAttribute(
            'aria-label',
            isMuted
                ? 'Always unmute Instagram videos'
                : 'Always mute Instagram videos',
        )
    }

    private enforceMutedPreference(): boolean {
        const mutedPreference = this.deps.getMutedPreference()
        if (mutedPreference == null || this.video.muted === mutedPreference) {
            return false
        }

        this.video.muted = mutedPreference
        this.updateVolumeDisplay()
        return true
    }

    private cancelSpeedPanelClose() {
        if (this.speedPanelCloseTimeout == null) {
            return
        }

        window.clearTimeout(this.speedPanelCloseTimeout)
        this.speedPanelCloseTimeout = null
    }

    private cancelVolumePanelClose() {
        if (this.volumePanelCloseTimeout == null) {
            return
        }

        window.clearTimeout(this.volumePanelCloseTimeout)
        this.volumePanelCloseTimeout = null
    }
}

function resolveIconUrl(
    iconPath: string | null,
    resolveExtensionUrl: (path: string) => string,
): string {
    if (!iconPath) {
        return ''
    }

    return resolveExtensionUrl(iconPath)
}

function shouldShowController(rect: DOMRect): boolean {
    return (
        rect.width >= MIN_VIDEO_WIDTH_PX &&
        rect.height >= MIN_VIDEO_HEIGHT_PX &&
        rect.bottom > 0 &&
        rect.top < window.innerHeight &&
        rect.right > 0 &&
        rect.left < window.innerWidth
    )
}

function getFiniteDuration(video: HTMLVideoElement): number | null {
    return Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : null
}

function getPlaybackRate(video: HTMLVideoElement): number {
    return Number.isFinite(video.playbackRate)
        ? clamp(video.playbackRate, MIN_PLAYBACK_RATE, MAX_PLAYBACK_RATE)
        : 1
}

function getVolume(video: HTMLVideoElement): number {
    return Number.isFinite(video.volume) ? clamp(video.volume, 0, 1) : 1
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max)
}

function rectContainsPoint(rect: DOMRect, clientX: number, clientY: number) {
    return (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
    )
}

function formatPlaybackRate(playbackRate: number): string {
    return Number(playbackRate.toFixed(2)).toString()
}

function formatTime(secondsValue: number): string {
    const seconds = Number.isFinite(secondsValue)
        ? Math.max(0, Math.floor(secondsValue))
        : 0
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    const remainingSeconds = seconds % 60

    if (hours > 0) {
        return `${hours}:${minutes.toString().padStart(2, '0')}:${remainingSeconds
            .toString()
            .padStart(2, '0')}`
    }

    return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`
}
