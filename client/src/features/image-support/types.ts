export type { ResolvedImageProps } from './ui/resolved-image'

export type ResolvedImageCandidateStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'unavailable'

export type UnavailableImageRetryOptions = {
    maxAttempts: number
    intervalMs: number
}

export type ResolvedImageCandidateChange = {
    source?: string
    resolvedSrc?: string
    status: ResolvedImageCandidateStatus
}
