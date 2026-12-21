import { Logic } from '@app/common/features/core/logic/logic'
import type { ViewerYoutubeToolMode } from '@/features/content-viewer/types'

export interface YouTubeInjectionViewInputs {
    isMemexUIReady: boolean
    isMobileInjection: boolean
    initialToolMode?: ViewerYoutubeToolMode
    syncMountPoints(): void
    openTranscriptInSidebar(): void
    summarizeVideo(): Promise<void>
}

type YouTubeInjectionViewDeps = {
    /** Recreate the action bar when the owning injection is replaced. */
    injectionIdentity: symbol
    initialInputs: YouTubeInjectionViewInputs
}

/**
 * Owns the injected action bar's measured layout and the work that waits for
 * the Memex UI to be ready: the initial tool mode and the mount point check.
 */
export class YouTubeInjectionViewLogic extends Logic<
    YouTubeInjectionViewDeps,
    {
        actionBarZoom: number
        mobileShellHeight: number | null
        timelineOpen: boolean
        speedControlsPinned: boolean
    }
> {
    readonly containerRef = { current: null as HTMLDivElement | null }
    readonly actionBarFrameRef = { current: null as HTMLDivElement | null }
    readonly actionBarRef = { current: null as HTMLDivElement | null }
    private didApplyInitialToolMode = false
    private timelineHovered = false
    private timelineFocused = false
    private timelineHideTimer?: ReturnType<typeof setTimeout>

    constructor(deps: YouTubeInjectionViewDeps) {
        super({
            deps,
            initialState: {
                actionBarZoom: 1,
                mobileShellHeight: null,
                timelineOpen: false,
                speedControlsPinned: false,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.applyInitialToolModeWhenReady()
        this.currentInputs.syncMountPoints()
    }

    protected onInputsChange(previous: YouTubeInjectionViewInputs): void {
        const current = this.currentInputs
        if (
            previous.isMemexUIReady !== current.isMemexUIReady ||
            previous.initialToolMode !== current.initialToolMode
        ) {
            this.applyInitialToolModeWhenReady()
        }
        if (previous.isMemexUIReady !== current.isMemexUIReady) {
            this.currentInputs.syncMountPoints()
        }
        if (
            previous.isMobileInjection !== current.isMobileInjection &&
            !current.isMobileInjection
        ) {
            this.setState({ actionBarZoom: 1, mobileShellHeight: null })
        }
    }

    private applyInitialToolModeWhenReady(): void {
        const { initialToolMode, isMemexUIReady } = this.currentInputs
        if (
            this.didApplyInitialToolMode ||
            !initialToolMode ||
            !isMemexUIReady
        ) {
            return
        }

        this.didApplyInitialToolMode = true
        if (initialToolMode === 'transcript') {
            this.currentInputs.openTranscriptInSidebar()
        } else if (initialToolMode === 'summary') {
            void this.currentInputs.summarizeVideo()
        }
    }

    setActionBarZoom = (actionBarZoom: number) =>
        this.setState({ actionBarZoom })
    setMobileShellHeight = (mobileShellHeight: number | null) =>
        this.setState({ mobileShellHeight })

    private updateTimelineVisibility() {
        clearTimeout(this.timelineHideTimer)
        if (this.timelineHovered || this.timelineFocused) {
            this.setState({ timelineOpen: true })
        } else {
            this.timelineHideTimer = setTimeout(
                () => this.setState({ timelineOpen: false }),
                350,
            )
        }
    }

    setTimelineHovered = (hovered: boolean) => {
        if (this.currentInputs.isMobileInjection) return
        this.timelineHovered = hovered
        this.updateTimelineVisibility()
    }

    handleTimelineFocus = (event: { target: HTMLElement }) => {
        if (
            this.currentInputs.isMobileInjection ||
            !event.target.matches(':focus-visible')
        )
            return
        this.timelineFocused = true
        this.updateTimelineVisibility()
    }

    handleTimelineBlur = (event: {
        currentTarget: HTMLElement
        relatedTarget: Node | null
    }) => {
        if (
            !this.timelineFocused ||
            event.currentTarget.contains(event.relatedTarget)
        )
            return
        this.timelineFocused = false
        this.updateTimelineVisibility()
    }

    toggleSpeedControls = () =>
        this.setState({ speedControlsPinned: !this.state.speedControlsPinned })

    protected async onCleanup(): Promise<void> {
        clearTimeout(this.timelineHideTimer)
    }
}
