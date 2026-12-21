import type { SearchLogic } from './logic'
import { Logic } from '@app/common/features/core/logic/logic'

const MOBILE_PULL_REFRESH_THRESHOLD_PX = 82

const MOBILE_PULL_REFRESH_MAX_DISTANCE_PX = 130

const MOBILE_PULL_REFRESH_RESISTANCE = 0.55

type SearchMobilePullRefreshInputs = {
    isMobilePhoneDashboard: boolean
    isDragSelectionActive: boolean
    scrollContainerRef: { current: HTMLDivElement | null }
    indicatorRef: { current: HTMLDivElement | null }
}

type PullRefreshTouchEvent = {
    target: EventTarget | null
    touches: { length: number; [index: number]: { clientY: number } }
    preventDefault: () => void
}

/** Runs the pull-to-refresh gesture of the phone dashboard results. */
export class SearchMobilePullRefreshLogic extends Logic<
    {
        searchLogic: Pick<
            SearchLogic,
            'state' | 'refreshContentFromPullGesture'
        >
        initialInputs: SearchMobilePullRefreshInputs
    },
    Record<never, never>
> {
    private touchStartY: number | null = null
    private progress = 0
    private isTracking = false

    constructor(deps: {
        searchLogic: Pick<
            SearchLogic,
            'state' | 'refreshContentFromPullGesture'
        >
        initialInputs: SearchMobilePullRefreshInputs
    }) {
        super({ deps, initialState: {} })
    }

    private setIndicatorProgress(progress: number): void {
        const indicator = this.currentInputs.indicatorRef.current
        if (indicator == null) {
            return
        }
        const clampedProgress = Math.max(0, Math.min(1, progress))
        indicator.style.opacity = String(clampedProgress)
        indicator.style.visibility = clampedProgress > 0 ? 'visible' : 'hidden'
        indicator.style.transform = `translateY(${-8 + clampedProgress * 22}px) scale(${0.9 + clampedProgress * 0.1})`
        indicator.dataset.accepted = clampedProgress >= 1 ? 'true' : 'false'
    }

    private canStart(target: EventTarget | null): boolean {
        const inputs = this.currentInputs
        if (
            !inputs.isMobilePhoneDashboard ||
            this.deps.searchLogic.state.loadState === 'running' ||
            inputs.isDragSelectionActive
        ) {
            return false
        }
        const scrollContainer = inputs.scrollContainerRef.current
        if (scrollContainer == null || scrollContainer.scrollTop > 0) {
            return false
        }
        return (
            !(target instanceof Element) ||
            target.closest(
                'input, textarea, select, button, a, [contenteditable="true"], [role="button"]',
            ) == null
        )
    }

    handleTouchStart = (event: PullRefreshTouchEvent): void => {
        if (!this.canStart(event.target) || event.touches.length === 0) {
            this.touchStartY = null
            this.isTracking = false
            this.setIndicatorProgress(0)
            return
        }
        this.touchStartY = event.touches[0].clientY
        this.progress = 0
        this.isTracking = true
        this.setIndicatorProgress(0)
    }

    handleTouchMove = (event: PullRefreshTouchEvent): void => {
        const startY = this.touchStartY
        const scrollContainer = this.currentInputs.scrollContainerRef.current
        if (
            startY == null ||
            scrollContainer == null ||
            event.touches.length === 0 ||
            !this.isTracking
        ) {
            return
        }
        const rawPullDistance = event.touches[0].clientY - startY
        if (rawPullDistance <= 0 || scrollContainer.scrollTop > 0) {
            this.progress = 0
            this.setIndicatorProgress(0)
            return
        }
        event.preventDefault()
        const resistedPullDistance = Math.min(
            MOBILE_PULL_REFRESH_MAX_DISTANCE_PX,
            rawPullDistance * MOBILE_PULL_REFRESH_RESISTANCE,
        )
        const progress = Math.min(
            1,
            resistedPullDistance / MOBILE_PULL_REFRESH_THRESHOLD_PX,
        )
        this.progress = progress
        this.setIndicatorProgress(progress)
    }

    finish = (): void => {
        if (!this.isTracking) {
            return
        }
        const shouldRefresh = this.progress >= 1
        this.touchStartY = null
        this.progress = 0
        this.isTracking = false
        this.setIndicatorProgress(0)
        if (shouldRefresh) {
            this.deps.searchLogic.refreshContentFromPullGesture()
        }
    }
}
