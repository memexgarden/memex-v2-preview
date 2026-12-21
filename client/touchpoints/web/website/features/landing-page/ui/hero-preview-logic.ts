import { Logic } from '@app/common/features/core/logic/logic'
import { observeResize } from '@/features/core/logic/observe-resize'
import { scheduleAfterIdle } from '@/utils/schedule-after-idle'
import {
    INTEGRATION_SERVICE_PILLS,
    type IntegrationService,
} from './mcp-simulation-logic'

export const sections = [
    'Save & Search',
    'Ask your agent',
    'Summarize',
    'Highlights & Notes',
] as const

type Section = (typeof sections)[number]
type FrameKey = 'summary' | 'notes'

const FRAME_WARM_ORDER: readonly FrameKey[] = ['summary', 'notes']

const SECTION_FRAMES: Partial<Record<Section, FrameKey>> = {
    Summarize: 'summary',
    'Highlights & Notes': 'notes',
}

// CSS width of an iPhone 16. The phone screen in hero-preview.tsx lays out at this width (`w-98.25`).
const PHONE_VIEWPORT_WIDTH_PX = 393
// The frame's load event precedes its async session and first content paint.
// Space out background boots even when the main thread is idle during fetches.
const FRAME_STARTUP_HEAD_START_MS = 800
const READER_WARM_IDLE_TIMEOUT_MS = 2_000

export class HeroPreviewLogic extends Logic<
    Record<string, never>,
    {
        summaryMounted: boolean
        notesMounted: boolean
        agentMounted: boolean
        provider: IntegrationService
        phoneViewportScale: number
    }
> {
    readonly previewRef: { current: HTMLDivElement | null } = { current: null }
    readonly phoneScreenRef: { current: HTMLDivElement | null } = {
        current: null,
    }
    private loadedFrames = new Set<FrameKey>()
    private waitingForWindowLoad = false
    private cancelBackgroundWarm: (() => void) | null = null

    constructor(deps: Record<string, never>) {
        super({
            deps,
            initialState: {
                summaryMounted: false,
                notesMounted: false,
                agentMounted: false,
                provider: INTEGRATION_SERVICE_PILLS[0],
                phoneViewportScale: 1,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.waitingForWindowLoad = false
        if (this.phoneScreenRef.current) {
            this.registerCleanup(
                observeResize(this.phoneScreenRef.current, ([entry]) =>
                    this.setState({
                        phoneViewportScale:
                            entry.contentRect.width / PHONE_VIEWPORT_WIDTH_PX,
                    }),
                ),
            )
        }
        this.registerCleanup(() => this.clearBackgroundWarm())
        // The eager dashboard participates in window.load. Its own load event
        // can fire before React hydrates, so use the document readiness gate.
        this.scheduleNextBackgroundFrame()
        this.startProviderRotation()
    }

    private startProviderRotation(): void {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches)
            return
        let index = 0
        const rotation = window.setInterval(() => {
            index = (index + 1) % INTEGRATION_SERVICE_PILLS.length
            this.setState({ provider: INTEGRATION_SERVICE_PILLS[index] })
        }, 3200 / 1.5)
        this.registerCleanup(() => window.clearInterval(rotation))
    }

    private clearBackgroundWarm(): void {
        this.cancelBackgroundWarm?.()
        this.cancelBackgroundWarm = null
    }

    private isSection(value: unknown): value is Section {
        return sections.some((section) => section === value)
    }

    private isFrameMounted(frame: FrameKey): boolean {
        if (frame === 'summary') return this.state.summaryMounted
        return this.state.notesMounted
    }

    private hasLoadingFrame(): boolean {
        return FRAME_WARM_ORDER.some(
            (frame) =>
                this.isFrameMounted(frame) && !this.loadedFrames.has(frame),
        )
    }

    private getNextUnmountedFrame(): FrameKey | null {
        return (
            FRAME_WARM_ORDER.find((frame) => !this.isFrameMounted(frame)) ??
            null
        )
    }

    private mountFrame(frame: FrameKey): void {
        if (this.isFrameMounted(frame)) return
        if (frame === 'summary') {
            this.setState({ summaryMounted: true })
        } else {
            this.setState({ notesMounted: true })
        }
    }

    private handleFrameLoad(frame: FrameKey): void {
        if (this.signal.aborted) return
        this.loadedFrames.add(frame)
        this.scheduleNextBackgroundFrame()
    }

    // Warm remaining reader iframes one by one in idle time once the page and
    // every mounted iframe have finished loading.
    private scheduleNextBackgroundFrame(): void {
        if (
            this.signal.aborted ||
            this.hasLoadingFrame() ||
            this.getNextUnmountedFrame() == null
        ) {
            return
        }

        if (document.readyState !== 'complete') {
            if (this.waitingForWindowLoad) return
            this.waitingForWindowLoad = true
            window.addEventListener(
                'load',
                () => {
                    this.waitingForWindowLoad = false
                    this.scheduleNextBackgroundFrame()
                },
                { once: true, signal: this.signal },
            )
            return
        }

        if (this.cancelBackgroundWarm != null) return

        let cancelIdle: (() => void) | null = null
        const timerId = window.setTimeout(() => {
            if (this.signal.aborted) return
            cancelIdle = scheduleAfterIdle(() => {
                this.cancelBackgroundWarm = null
                if (this.signal.aborted || this.hasLoadingFrame()) return
                const nextFrame = this.getNextUnmountedFrame()
                if (nextFrame != null) {
                    this.mountFrame(nextFrame)
                }
            }, READER_WARM_IDLE_TIMEOUT_MS)
        }, FRAME_STARTUP_HEAD_START_MS)
        this.cancelBackgroundWarm = () => {
            window.clearTimeout(timerId)
            cancelIdle?.()
        }
    }

    onSummaryLoad = (): void => this.handleFrameLoad('summary')

    onNotesLoad = (): void => this.handleFrameLoad('notes')

    scrollToPreview = (): void => {
        this.previewRef.current?.scrollIntoView({
            block: 'start',
            behavior: window.matchMedia('(prefers-reduced-motion: reduce)')
                .matches
                ? 'instant'
                : 'smooth',
        })
    }

    onTabChange = (value: unknown): void => {
        if (!this.isSection(value)) return

        if (value === 'Ask your agent') {
            if (!this.state.agentMounted) {
                this.setState({ agentMounted: true })
            }
            return
        }

        const frame = SECTION_FRAMES[value]
        if (frame != null && !this.isFrameMounted(frame)) {
            this.clearBackgroundWarm()
            this.mountFrame(frame)
        }
    }
}
