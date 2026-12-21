import type { TaskState } from '@app/common/features/core/logic/logic'

export type MemexHandleProfileEditIssue =
    | { kind: 'blocked'; message: string }
    | { kind: 'requiresLifetime'; message: string }

export interface MemexHandleValidationResult {
    isValid: boolean
    message: string | null
    issueKind:
        | MemexHandleProfileEditIssue['kind']
        | 'taken'
        | 'checkError'
        | null
    availabilityState: TaskState
}

export function getMemexHandleProfileEditIssue(params: {
    handle?: string | null
    required?: boolean
    isLifetimePlan: boolean
}): MemexHandleProfileEditIssue | null {
    const handle = params.handle?.trim() ?? ''
    if (!handle) {
        return null
    }

    if (!/^[A-Za-z0-9._~-]+$/.test(handle)) {
        return {
            kind: 'blocked',
            message:
                'Handles may contain letters, numbers, hyphens, underscores, periods, and tildes.',
        }
    }

    if (handle.length <= 3) {
        return {
            kind: 'blocked',
            message: 'Handles with 1-3 characters are not available yet.',
        }
    }

    if (handle.length <= 5 && !params.isLifetimePlan) {
        return {
            kind: 'requiresLifetime',
            message: 'Handles with 4 or 5 characters require a Lifetime plan.',
        }
    }

    return null
}

export function getMemexHandleProfileEditError(params: {
    handle?: string | null
    required?: boolean
    isLifetimePlan: boolean
}): string | null {
    return getMemexHandleProfileEditIssue(params)?.message ?? null
}
