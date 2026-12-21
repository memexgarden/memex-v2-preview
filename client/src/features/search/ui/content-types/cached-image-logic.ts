import { Logic } from '@app/common/features/core/logic/logic'
import type { ResolvedImageCandidateChange } from '@/features/image-support/types'

interface CachedImageLogicDependencies {
    candidateSourcesKey: string
    candidateCount: number
}

interface CachedImageLogicState {
    candidateIndex: number
    hasLoaded: boolean
    directLoadFailed: boolean
    shouldUseResolvedFallback: boolean
}

export class CachedImageLogic extends Logic<
    { initialInputs: CachedImageLogicDependencies },
    CachedImageLogicState
> {
    private fallbackTimeoutId: number | null = null
    private lastImageSrc: string | undefined

    constructor(deps: { initialInputs: CachedImageLogicDependencies }) {
        super({
            deps,
            initialState: {
                candidateIndex: 0,
                hasLoaded: false,
                directLoadFailed: false,
                shouldUseResolvedFallback: false,
            },
        })
    }

    protected onInputsChange(oldDeps: CachedImageLogicDependencies): void {
        const newDeps = this.currentInputs
        if (oldDeps.candidateSourcesKey !== newDeps.candidateSourcesKey) {
            this.clearFallbackTimer()
            this.lastImageSrc = undefined
            this.setState({
                candidateIndex: 0,
                hasLoaded: false,
                directLoadFailed: false,
                shouldUseResolvedFallback: false,
            })
        }
    }

    syncSource(params: {
        activeSrc?: string
        imageSrc?: string
        shouldUseDirectSource: boolean
        status: string
        fallbackDelayMs: number
    }): void {
        if (this.lastImageSrc !== params.imageSrc) {
            this.lastImageSrc = params.imageSrc
            this.setState({ hasLoaded: false, directLoadFailed: false })
        }

        const shouldScheduleFallback =
            params.shouldUseDirectSource &&
            !this.state.shouldUseResolvedFallback &&
            !this.state.hasLoaded &&
            !!params.activeSrc

        if (shouldScheduleFallback && this.fallbackTimeoutId == null) {
            this.fallbackTimeoutId = window.setTimeout(() => {
                this.fallbackTimeoutId = null
                this.setState({ shouldUseResolvedFallback: true })
            }, params.fallbackDelayMs)
        } else if (!shouldScheduleFallback) {
            this.clearFallbackTimer()
        }

        if (
            (!params.shouldUseDirectSource ||
                this.state.shouldUseResolvedFallback) &&
            params.status === 'unavailable'
        ) {
            this.advanceCandidate()
        }
    }

    handleResolvedSourceChange = (params: {
        change: ResolvedImageCandidateChange
        activeSrc?: string
        shouldUseDirectSource: boolean
        fallbackDelayMs: number
    }): void => {
        const hasResolvedFallback =
            params.shouldUseDirectSource &&
            this.state.shouldUseResolvedFallback &&
            params.change.status === 'ready' &&
            params.change.resolvedSrc != null
        const imageSrc =
            params.shouldUseDirectSource && !hasResolvedFallback
                ? params.activeSrc
                : params.change.resolvedSrc
        this.syncSource({
            activeSrc: params.activeSrc,
            imageSrc,
            shouldUseDirectSource: params.shouldUseDirectSource,
            status: params.change.status,
            fallbackDelayMs: params.fallbackDelayMs,
        })
    }

    handleImageLoad = (): void => {
        this.clearFallbackTimer()
        this.setState({ hasLoaded: true, directLoadFailed: false })
    }

    handleImageError = (shouldUseDirectSource: boolean): void => {
        this.setState({
            hasLoaded: false,
            directLoadFailed: shouldUseDirectSource,
        })
        if (this.advanceCandidate()) {
            return
        }
        if (shouldUseDirectSource && !this.state.shouldUseResolvedFallback) {
            this.setState({ shouldUseResolvedFallback: true })
        }
    }

    disposeFallbackTimer(): void {
        this.clearFallbackTimer()
    }

    protected async onCleanup(): Promise<void> {
        this.disposeFallbackTimer()
    }

    private advanceCandidate(): boolean {
        if (
            this.state.candidateIndex >=
            this.currentInputs.candidateCount - 1
        ) {
            return false
        }
        this.clearFallbackTimer()
        this.setState({
            candidateIndex: this.state.candidateIndex + 1,
            directLoadFailed: false,
            shouldUseResolvedFallback: false,
        })
        return true
    }

    private clearFallbackTimer(): void {
        if (this.fallbackTimeoutId == null) {
            return
        }
        window.clearTimeout(this.fallbackTimeoutId)
        this.fallbackTimeoutId = null
    }
}
