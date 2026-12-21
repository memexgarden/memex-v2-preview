import { Effect } from 'effect'
import { Logic } from '@app/common/features/core/logic/logic'
import { runTask } from '@app/common/features/core/logic/logic-task'
import { LatestRequest } from '@app/common/features/cancellation/latest-request'
import { base64ToDataUrl } from '@app/common/utils/blob-utils'
import type { ImageRenderProfileId } from '@app/common/utils/image-url'

import type { FrontendLogicProps } from '@/features/core/logic/types'
import type { ExtDependencies } from '@/types'
import {
    isBackgroundFetchableImageUrl,
    isDirectUiSafeImageUrl,
} from '../allowed-remote-image-hosts'

import type {
    ResolvedImageCandidateChange,
    ResolvedImageCandidateStatus,
    UnavailableImageRetryOptions,
} from '../types'

export type {
    ResolvedImageCandidateChange,
    ResolvedImageCandidateStatus,
    UnavailableImageRetryOptions,
} from '../types'

export type ResolvedImageCandidateOptions = {
    enabled?: boolean
    profile?: ImageRenderProfileId
    maxAgeMs?: number
    refreshKey?: unknown
    retryUnavailable?: UnavailableImageRetryOptions
    onChange?: (change: ResolvedImageCandidateChange) => void
}

export interface ResolvedImageCandidateLogicDependencies extends ResolvedImageCandidateOptions {
    src?: string
    imageSupport?: ExtDependencies['bgModules']['imageSupport']
}

export interface ResolvedImageCandidateLogicState {
    resolvedSrc?: string
    status: ResolvedImageCandidateStatus
}

const normalizeImageResolverSrc = (src: string): string => {
    if (src.startsWith('data:') || src.startsWith('blob:')) {
        return src
    }

    try {
        return new URL(
            src,
            typeof document !== 'undefined'
                ? document.baseURI
                : globalThis.location?.href,
        ).href
    } catch {
        return src
    }
}

const waitForRetryInterval = (
    intervalMs: number,
    signal: AbortSignal,
): Promise<void> =>
    new Promise((resolve) => {
        if (signal.aborted) {
            resolve()
            return
        }
        const finish = () => {
            globalThis.clearTimeout(timeout)
            signal.removeEventListener('abort', finish)
            resolve()
        }
        const timeout = globalThis.setTimeout(finish, intervalMs)
        signal.addEventListener('abort', finish, { once: true })
    })

export class ResolvedImageCandidateLogic extends Logic<
    FrontendLogicProps & {
        initialInputs: ResolvedImageCandidateLogicDependencies
    },
    ResolvedImageCandidateLogicState
> {
    private resolutionRequest: LatestRequest | null = null

    constructor(
        deps: FrontendLogicProps & {
            initialInputs: ResolvedImageCandidateLogicDependencies
        },
    ) {
        super({
            deps,
            initialState: { resolvedSrc: undefined, status: 'idle' },
        })
    }

    protected onInputsChange(
        previous: ResolvedImageCandidateLogicDependencies,
    ): void {
        if (
            this.resolutionRequest &&
            (previous.src !== this.currentInputs.src ||
                previous.imageSupport !== this.currentInputs.imageSupport ||
                previous.enabled !== this.currentInputs.enabled ||
                previous.profile !== this.currentInputs.profile ||
                previous.maxAgeMs !== this.currentInputs.maxAgeMs ||
                previous.refreshKey !== this.currentInputs.refreshKey ||
                previous.retryUnavailable?.maxAttempts !==
                    this.currentInputs.retryUnavailable?.maxAttempts ||
                previous.retryUnavailable?.intervalMs !==
                    this.currentInputs.retryUnavailable?.intervalMs)
        ) {
            void this.resolveCandidate()
        }
    }

    protected async onInitialize(): Promise<void> {
        this.resolutionRequest = new LatestRequest(this.signal)
        await this.resolveCandidate()
    }

    protected async onCleanup(): Promise<void> {
        this.resolutionRequest?.cancel()
        this.resolutionRequest = null
    }

    private async resolveCandidate(): Promise<void> {
        const signal = this.resolutionRequest?.start()
        if (signal) await this.resolve(signal)
    }

    private publish(
        signal: AbortSignal,
        resolvedSrc: string | undefined,
        status: ResolvedImageCandidateStatus,
    ): void {
        if (signal.aborted || this.signal.aborted) {
            return
        }

        this.setState({ resolvedSrc, status })
        this.currentInputs.onChange?.({
            source: this.currentInputs.src,
            resolvedSrc,
            status,
        })
    }

    private async resolve(signal: AbortSignal): Promise<void> {
        const normalizedSrc = this.currentInputs.src
            ? normalizeImageResolverSrc(this.currentInputs.src)
            : undefined

        if (!normalizedSrc || this.currentInputs.enabled === false) {
            this.publish(signal, undefined, 'idle')
            return
        }

        if (isDirectUiSafeImageUrl(normalizedSrc)) {
            this.publish(signal, normalizedSrc, 'ready')
            return
        }

        if (!isBackgroundFetchableImageUrl(normalizedSrc)) {
            this.publish(signal, undefined, 'unavailable')
            return
        }

        const imageSupport = this.currentInputs.imageSupport
        if (typeof imageSupport?.fetchImage !== 'function') {
            this.publish(signal, undefined, 'unavailable')
            return
        }

        this.publish(signal, undefined, 'loading')
        const retryOptions = this.currentInputs.retryUnavailable
        const maxAttempts = retryOptions
            ? Math.max(1, retryOptions.maxAttempts)
            : 1
        const fetchImageParams = {
            url: normalizedSrc,
            ...(this.currentInputs.profile == null
                ? {}
                : { profile: this.currentInputs.profile }),
            ...(this.currentInputs.maxAgeMs == null
                ? {}
                : { maxAgeMs: this.currentInputs.maxAgeMs }),
            ...(retryOptions ? { bypassRecentFailure: true } : {}),
        }

        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            if (signal.aborted || this.signal.aborted) {
                return
            }
            const outcome = await runTask({
                name: 'fetchImage',
                signal,
                deps: this.deps,
                task: () =>
                    Effect.tryPromise({
                        try: async () => {
                            const fetchedImage =
                                await imageSupport.fetchImage(fetchImageParams)
                            if (signal.aborted || this.signal.aborted) {
                                return
                            }
                            this.publish(
                                signal,
                                base64ToDataUrl(
                                    fetchedImage.bytesBase64,
                                    fetchedImage.mimeType,
                                ),
                                'ready',
                            )
                        },
                        catch: (error) => error,
                    }),
            })
            if (
                signal.aborted ||
                this.signal.aborted ||
                outcome.kind === 'interrupted' ||
                outcome.kind === 'success'
            ) {
                return
            }
            if (attempt < maxAttempts && retryOptions) {
                await waitForRetryInterval(retryOptions.intervalMs, signal)
                if (signal.aborted || this.signal.aborted) {
                    return
                }
            }
        }

        if (signal.aborted || this.signal.aborted) {
            return
        }
        this.publish(signal, undefined, 'unavailable')
    }
}
