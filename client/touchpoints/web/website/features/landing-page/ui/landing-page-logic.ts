import { Logic } from '@app/common/features/core/logic/logic'
import type { LandingDemoSurface } from '../types'

import {
    ANNOTATE_PREVIEW_OPTIONS,
    SUMMARIZE_PREVIEW_OPTIONS,
    FEATURE_STEPS,
    FEATURE_STEP_TO_SECTION_ID,
    LANDING_PAGE_SECTION_IDS,
    LANDING_PAGE_VISIBLE_SECTION_IDS,
    getFeatureStepForSectionId,
    type AnnotatePreviewMode,
    type FeatureStep,
    type LandingPageSectionId,
    type SummarizePreviewMode,
} from './content'
import {
    HERO_GRADIENT_DISAPPEAR_HEIGHT,
    getActiveSectionIndexForViewport,
    type LandingPageVirtualSectionState,
} from './logic'

type SectionLayout = {
    top: number
    height: number
    progress: number
    isActive: boolean
}
type SectionLayouts = Record<LandingPageSectionId, SectionLayout>

const createInitialSectionLayouts = (): SectionLayouts =>
    LANDING_PAGE_SECTION_IDS.reduce((layouts, sectionId) => {
        layouts[sectionId] = { top: 0, height: 0, progress: 0, isActive: false }
        return layouts
    }, {} as SectionLayouts)

const createInitialVirtualSectionState =
    (): LandingPageVirtualSectionState => ({
        beatCount: 4,
        activeBeat: 0,
        progress: 0,
        beatProgress: 0,
    })

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))

export const getSummarizeDemoSurface = (
    mode: SummarizePreviewMode,
): LandingDemoSurface => {
    if (mode === 'videos') {
        return 'youtube-ai-chat'
    }
    if (mode === 'pdf') {
        return 'pdf-ai-chat'
    }
    return 'web-ai-chat'
}

const SUMMARIZE_PREVIEW_CYCLE_MODES: ReadonlyArray<SummarizePreviewMode> = [
    'web',
    'videos',
    'pdf',
]
const PREVIEW_MODE_CYCLE_INTERVAL_MS = 3000

export interface LandingPageLogicState {
    readerPreviewQuery: string
    activeStep: FeatureStep
    annotatePreviewMode: AnnotatePreviewMode
    summarizePreviewMode: SummarizePreviewMode
    activeSectionIndex: number
    heroGradientOpacity: number
    heroTransitionProgress: number
    scrollDirection: 'down' | 'up'
    sectionLayouts: SectionLayouts
    sectionRefCallbacks: Record<
        LandingPageSectionId,
        (node: HTMLElement | null) => void
    >
    askSectionVirtualScrollState: LandingPageVirtualSectionState
    scrollViewportElement: HTMLDivElement | null
    /** Stays true once the Save section is active, has progress, or is at least 10% visible. */
    hasRevealedSaveFeaturePreview: boolean
}

export class LandingPageLogic extends Logic<
    Record<string, never>,
    LandingPageLogicState
> {
    readonly scrollViewportRef: { current: HTMLDivElement | null } = {
        current: null,
    }
    readonly featureProgressRef: { current: HTMLElement | null } = {
        current: null,
    }
    private readonly sectionRefs: Partial<
        Record<LandingPageSectionId, HTMLElement | null>
    > = {}
    private previousScrollTop = 0
    private previewModeCycleStep: FeatureStep | null = null
    private previewModeCycleIntervalId: number | null = null

    constructor(deps: Record<string, never>) {
        super({
            deps,
            initialState: {
                activeStep: FEATURE_STEPS[0],
                annotatePreviewMode: ANNOTATE_PREVIEW_OPTIONS[0].id,
                summarizePreviewMode: SUMMARIZE_PREVIEW_OPTIONS[0].id,
                readerPreviewQuery: '',
                activeSectionIndex: 0,
                heroGradientOpacity: 1,
                heroTransitionProgress: 0,
                scrollDirection: 'down',
                sectionLayouts: createInitialSectionLayouts(),
                sectionRefCallbacks: Object.fromEntries(
                    LANDING_PAGE_SECTION_IDS.map((sectionId) => [
                        sectionId,
                        (node: HTMLElement | null) =>
                            this.setSectionRef(sectionId, node),
                    ]),
                ) as LandingPageLogicState['sectionRefCallbacks'],
                askSectionVirtualScrollState:
                    createInitialVirtualSectionState(),
                scrollViewportElement: null,
                hasRevealedSaveFeaturePreview: false,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.syncPreviewModeCycle()
    }

    protected async onCleanup(): Promise<void> {
        this.stopPreviewModeCycle()
    }

    get activeSection(): LandingPageSectionId {
        return this.getActiveSection(this.state.activeSectionIndex)
    }

    getActiveSection(activeSectionIndex: number): LandingPageSectionId {
        return LANDING_PAGE_VISIBLE_SECTION_IDS[activeSectionIndex]
    }

    setActiveStep = (activeStep: FeatureStep): void => {
        this.setState({ activeStep })
        this.syncPreviewModeCycle()
    }
    setAnnotatePreviewMode = (annotatePreviewMode: AnnotatePreviewMode): void =>
        this.setState({ annotatePreviewMode })
    setSummarizePreviewMode = (
        summarizePreviewMode: SummarizePreviewMode,
    ): void => this.setState({ summarizePreviewMode })

    setScrollViewportElement = (node: HTMLDivElement | null): void => {
        this.scrollViewportRef.current = node
        this.setState({ scrollViewportElement: node })
    }

    setSectionRef = (
        sectionId: LandingPageSectionId,
        node: HTMLElement | null,
    ): void => {
        this.sectionRefs[sectionId] = node
        this.syncLayoutFromScroll(
            this.scrollViewportRef.current?.scrollTop ?? 0,
        )
    }

    handleScroll = (event: { currentTarget: HTMLDivElement }): void =>
        this.syncLayoutFromScroll(event.currentTarget.scrollTop)

    scrollToSection = (
        sectionId: LandingPageSectionId,
        options?: { behavior?: ScrollBehavior },
    ): void => {
        const viewport = this.scrollViewportRef.current
        const index = LANDING_PAGE_VISIBLE_SECTION_IDS.indexOf(sectionId)
        if (viewport == null || index < 0) return
        const top =
            this.state.sectionLayouts[sectionId]?.top ??
            index * viewport.clientHeight
        viewport.scrollTo({ top, behavior: options?.behavior ?? 'smooth' })
    }

    /** Shows a summarize preview mode and opens its demo in a new tab. */
    selectSummarizePreviewMode = (
        mode: SummarizePreviewMode,
        demoUrls: Record<LandingDemoSurface, string>,
    ): void => {
        this.setSummarizePreviewMode(mode)
        if (mode === 'web' || mode === 'videos' || mode === 'pdf') {
            window.open(
                demoUrls[getSummarizeDemoSurface(mode)],
                '_blank',
                'noopener,noreferrer',
            )
        }
    }

    scrollToPricingAnchor = (): void => {
        const viewport = this.scrollViewportRef.current
        const pricingSection = document.getElementById('pricing')
        if (viewport == null || pricingSection == null) {
            window.location.hash = 'pricing'
            return
        }
        window.history.pushState(null, '', '#pricing')
        const viewportRect = viewport.getBoundingClientRect()
        const sectionRect = pricingSection.getBoundingClientRect()
        viewport.scrollTo({
            top: viewport.scrollTop + sectionRect.top - viewportRect.top,
            behavior: 'smooth',
        })
    }

    scrollToLandingAnchor = (sectionId: LandingPageSectionId): void => {
        window.history.pushState(null, '', `#${sectionId}`)
        this.scrollToSection(sectionId)
    }

    handleLandingAnchorClick = (
        event: { preventDefault: () => void },
        sectionId: LandingPageSectionId,
    ): void => {
        event.preventDefault()
        this.scrollToLandingAnchor(sectionId)
    }

    scrollToFeatureStep = (step: FeatureStep): void => {
        this.setActiveStep(step)
        this.scrollToSection(FEATURE_STEP_TO_SECTION_ID[step])
    }

    private syncLayoutFromScroll(scrollTop: number): void {
        const viewport = this.scrollViewportRef.current
        if (viewport == null) return
        const viewportHeight = Math.max(1, viewport.clientHeight)
        const layouts = createInitialSectionLayouts()
        let top = 0
        for (const sectionId of LANDING_PAGE_VISIBLE_SECTION_IDS) {
            const height = Math.max(
                viewportHeight,
                this.sectionRefs[sectionId]?.offsetHeight ?? 0,
            )
            layouts[sectionId] = {
                top,
                height,
                progress: clamp01((scrollTop - top) / height),
                isActive: false,
            }
            top += height
        }
        const activeSectionIndex = getActiveSectionIndexForViewport({
            layouts,
            scrollTop,
            viewportHeight,
            sectionIds: LANDING_PAGE_VISIBLE_SECTION_IDS,
        })
        layouts[LANDING_PAGE_VISIBLE_SECTION_IDS[activeSectionIndex]].isActive =
            true
        const activeStep =
            getFeatureStepForSectionId(
                LANDING_PAGE_VISIBLE_SECTION_IDS[activeSectionIndex],
            ) ?? this.state.activeStep
        const searchProgress = layouts['feature-search'].progress
        const beatCount = 4
        const progress = clamp01(searchProgress)
        this.setState({
            readerPreviewQuery:
                viewport.clientWidth <= 640 ? '&mobilePreview=1' : '',
            sectionLayouts: layouts,
            activeSectionIndex,
            activeStep,
            heroGradientOpacity: clamp01(
                1 - scrollTop / HERO_GRADIENT_DISAPPEAR_HEIGHT,
            ),
            heroTransitionProgress: clamp01(
                scrollTop / Math.max(1, layouts.hero.height),
            ),
            scrollDirection: scrollTop < this.previousScrollTop ? 'up' : 'down',
            askSectionVirtualScrollState: {
                beatCount,
                activeBeat: Math.min(
                    beatCount - 1,
                    Math.floor(progress * beatCount),
                ),
                progress,
                beatProgress: (progress * beatCount) % 1,
            },
        })
        this.previousScrollTop = scrollTop
        this.syncPreviewModeCycle()
        this.revealSaveFeaturePreview(scrollTop, viewportHeight)
    }

    private syncPreviewModeCycle(): void {
        const activeSectionStep = getFeatureStepForSectionId(this.activeSection)
        const cycleStep =
            activeSectionStep === 'Annotate' ||
            activeSectionStep === 'Summarize'
                ? activeSectionStep
                : null
        if (cycleStep === this.previewModeCycleStep) {
            return
        }
        this.stopPreviewModeCycle()
        this.previewModeCycleStep = cycleStep
        if (cycleStep == null || this.signal.aborted) {
            return
        }
        this.previewModeCycleIntervalId = window.setInterval(() => {
            if (cycleStep === 'Annotate') {
                this.showNextAnnotatePreviewMode()
            } else {
                this.showNextSummarizePreviewMode()
            }
        }, PREVIEW_MODE_CYCLE_INTERVAL_MS)
    }

    private stopPreviewModeCycle(): void {
        if (this.previewModeCycleIntervalId != null) {
            window.clearInterval(this.previewModeCycleIntervalId)
            this.previewModeCycleIntervalId = null
        }
        this.previewModeCycleStep = null
    }

    private showNextAnnotatePreviewMode(): void {
        const currentIndex = ANNOTATE_PREVIEW_OPTIONS.findIndex(
            (option) => option.id === this.state.annotatePreviewMode,
        )
        const nextIndex =
            currentIndex < 0
                ? 0
                : (currentIndex + 1) % ANNOTATE_PREVIEW_OPTIONS.length
        this.setAnnotatePreviewMode(ANNOTATE_PREVIEW_OPTIONS[nextIndex].id)
    }

    private showNextSummarizePreviewMode(): void {
        const currentIndex = SUMMARIZE_PREVIEW_CYCLE_MODES.findIndex(
            (mode) => mode === this.state.summarizePreviewMode,
        )
        const nextIndex =
            currentIndex < 0
                ? 0
                : (currentIndex + 1) % SUMMARIZE_PREVIEW_CYCLE_MODES.length
        this.setSummarizePreviewMode(SUMMARIZE_PREVIEW_CYCLE_MODES[nextIndex])
    }

    private revealSaveFeaturePreview(
        scrollTop: number,
        viewportHeight: number,
    ): void {
        if (this.state.hasRevealedSaveFeaturePreview) {
            return
        }
        const saveSectionId = FEATURE_STEP_TO_SECTION_ID.Save
        const saveSection = this.state.sectionLayouts[saveSectionId]
        const hasMeasuredSaveSectionLayout =
            saveSection.top > 0 && saveSection.height > 0
        const visibleSaveSectionHeight = hasMeasuredSaveSectionLayout
            ? Math.max(
                  0,
                  Math.min(
                      scrollTop + viewportHeight,
                      saveSection.top + saveSection.height,
                  ) - Math.max(scrollTop, saveSection.top),
              )
            : 0
        const hasSaveSectionReachedVisibilityThreshold =
            hasMeasuredSaveSectionLayout &&
            visibleSaveSectionHeight / saveSection.height >= 0.1
        if (
            hasSaveSectionReachedVisibilityThreshold ||
            this.activeSection === saveSectionId ||
            saveSection.progress > 0
        ) {
            this.setState({ hasRevealedSaveFeaturePreview: true })
        }
    }
}
