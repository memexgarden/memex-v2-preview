import { Logic } from '@app/common/features/core/logic/logic'
import type { BrowserFileServiceInterface } from '@/services/browser-file'
import type { ResolvedImageCandidateChange } from '@/features/image-support/types'

export interface SearchImageCandidate {
    src: string
    shouldRetryUnavailable: boolean
}

interface ImageWithLoadingLogicDependencies {
    browserFileService?: BrowserFileServiceInterface
    candidateSources: SearchImageCandidate[]
    candidateSourcesKey: string
}

interface ImageWithLoadingLogicState {
    candidateIndex: number
    imageSrc: string | null
    isLoading: boolean
}

export class ImageWithLoadingLogic extends Logic<
    { initialInputs: ImageWithLoadingLogicDependencies },
    ImageWithLoadingLogicState
> {
    private retainedObjectUrl: {
        url: string
        browserFileService: BrowserFileServiceInterface
    } | null = null

    constructor(deps: { initialInputs: ImageWithLoadingLogicDependencies }) {
        super({
            deps,
            initialState: {
                candidateIndex: 0,
                imageSrc: null,
                isLoading: true,
            },
        })
    }

    protected onInputsChange(oldDeps: ImageWithLoadingLogicDependencies): void {
        const newDeps = this.currentInputs
        if (oldDeps.browserFileService !== newDeps.browserFileService) {
            this.releaseObjectUrl()
        }
        if (oldDeps.candidateSourcesKey !== newDeps.candidateSourcesKey) {
            this.releaseObjectUrl()
            this.setState({
                candidateIndex: 0,
                imageSrc: null,
                isLoading: true,
            })
        }
    }

    syncResolvedSource(params: {
        activeSrc?: string
        resolvedSrc?: string | null
        status: string
    }): void {
        this.syncObjectUrl(params.activeSrc)

        if (!params.activeSrc) {
            this.setState({ imageSrc: null, isLoading: false })
        } else if (
            params.activeSrc.startsWith('blob:') ||
            params.activeSrc.startsWith('data:')
        ) {
            this.setState({ imageSrc: params.activeSrc, isLoading: false })
        } else {
            this.setState({
                imageSrc: params.resolvedSrc ?? null,
                isLoading: params.status === 'loading',
            })
        }

        if (params.status === 'unavailable') {
            this.advanceCandidate()
        }
    }

    handleResolvedSourceChange = (
        change: ResolvedImageCandidateChange,
    ): void => {
        this.syncResolvedSource({
            activeSrc: change.source,
            resolvedSrc: change.resolvedSrc,
            status: change.status,
        })
    }

    handleImageLoad = (): void => this.setState({ isLoading: false })

    handleImageError = (): void => {
        const hasNextCandidate = this.advanceCandidate()
        this.setState({ imageSrc: null, isLoading: hasNextCandidate })
    }

    releaseRetainedSource(): void {
        this.releaseObjectUrl()
    }

    protected async onCleanup(): Promise<void> {
        this.releaseRetainedSource()
    }

    private advanceCandidate(): boolean {
        if (
            this.state.candidateIndex >=
            this.currentInputs.candidateSources.length - 1
        ) {
            return false
        }
        this.setState({ candidateIndex: this.state.candidateIndex + 1 })
        return true
    }

    private syncObjectUrl(activeSrc?: string): void {
        if (!activeSrc?.startsWith('blob:')) {
            this.releaseObjectUrl()
            return
        }
        if (this.retainedObjectUrl?.url === activeSrc) {
            return
        }
        const { browserFileService } = this.currentInputs
        if (!browserFileService) {
            throw new Error('Browser file service is not configured')
        }

        this.releaseObjectUrl()
        this.retainedObjectUrl = { url: activeSrc, browserFileService }
    }

    private releaseObjectUrl(): void {
        const retained = this.retainedObjectUrl
        if (retained) {
            retained.browserFileService.revokeObjectUrl(retained.url)
            this.retainedObjectUrl = null
        }
    }
}
