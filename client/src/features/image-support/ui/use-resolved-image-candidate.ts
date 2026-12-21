import { useLogic } from '@/features/core/logic/use-logic'

import { useUIContext } from '@/ui-scripts/context-provider'
import type { ExtDependencies } from '@/types'
import {
    ResolvedImageCandidateLogic,
    type ResolvedImageCandidateOptions,
    type ResolvedImageCandidateStatus,
    type UnavailableImageRetryOptions,
    type ResolvedImageCandidateChange,
} from './resolved-image-candidate-logic'

export type {
    ResolvedImageCandidateChange,
    ResolvedImageCandidateStatus,
    UnavailableImageRetryOptions,
}

export type { ResolvedImageCandidateOptions }

export function useResolvedImageCandidate(
    src?: string,
    options?: ResolvedImageCandidateOptions,
): {
    resolvedSrc?: string
    status: ResolvedImageCandidateStatus
} {
    const { bgModules } = useUIContext()
    return useResolvedImageCandidateWithBgModules(src, bgModules, options)
}

export function useResolvedImageCandidateWithBgModules(
    src: string | undefined,
    bgModules: ExtDependencies['bgModules'] | undefined,
    options?: ResolvedImageCandidateOptions,
): {
    resolvedSrc?: string
    status: ResolvedImageCandidateStatus
} {
    const candidate = {
        src,
        imageSupport: bgModules?.imageSupport,
        enabled: options?.enabled,
        profile: options?.profile,
        maxAgeMs: options?.maxAgeMs,
        refreshKey: options?.refreshKey,
        retryUnavailable: options?.retryUnavailable,
        onChange: options?.onChange,
    }
    const { state } = useLogic({
        LogicClass: ResolvedImageCandidateLogic,
        deps: { storage: {}, services: {}, api: {} },
        inputs: candidate,
    })

    return state
}
