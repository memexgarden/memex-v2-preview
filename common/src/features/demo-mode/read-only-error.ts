import { isDemoUserId } from './types'

export const READ_ONLY_DEMO_ACCOUNT_ERROR_CODE =
    'READ_ONLY_DEMO_ACCOUNT' as const

export const READ_ONLY_DEMO_ACCOUNT_ERROR_MESSAGE =
    'This is a read-only demo account. Sign up with your own account to make changes.'

export class ReadOnlyDemoAccountError extends Error {
    readonly httpStatus = 403
    readonly errorCode = READ_ONLY_DEMO_ACCOUNT_ERROR_CODE

    constructor(message = READ_ONLY_DEMO_ACCOUNT_ERROR_MESSAGE) {
        super(message)
        this.name = 'ReadOnlyDemoAccountError'
    }
}

export function assertUserCanWrite(userId: string | null | undefined): void {
    if (isDemoUserId(userId)) {
        throw new ReadOnlyDemoAccountError()
    }
}

export function isReadOnlyDemoAccountError(error: unknown): boolean {
    const visited = new Set<unknown>()

    const matches = (value: unknown): boolean => {
        if (value == null || visited.has(value)) {
            return false
        }
        if (typeof value === 'string') {
            return (
                value === READ_ONLY_DEMO_ACCOUNT_ERROR_CODE ||
                value.includes(READ_ONLY_DEMO_ACCOUNT_ERROR_MESSAGE)
            )
        }
        if (typeof value !== 'object') {
            return false
        }

        visited.add(value)
        const candidate = value as Record<string, unknown>
        if (
            candidate.errorCode === READ_ONLY_DEMO_ACCOUNT_ERROR_CODE ||
            candidate.code === READ_ONLY_DEMO_ACCOUNT_ERROR_CODE ||
            matches(candidate.message) ||
            matches(candidate.error) ||
            matches(candidate.details) ||
            matches(candidate.cause)
        ) {
            return true
        }

        return false
    }

    return matches(error)
}
