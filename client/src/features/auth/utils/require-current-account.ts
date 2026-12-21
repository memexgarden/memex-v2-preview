import type { AppAuthServiceInterface } from '../services/types'

const ACCOUNT_CHANGED = 'ACCOUNT_CHANGED'

export class AccountChangedError extends Error {
    readonly errorCode = ACCOUNT_CHANGED

    constructor() {
        super('Your account changed.')
    }
}

export function isAccountChangedError(error: unknown): boolean {
    return (
        error != null &&
        typeof error === 'object' &&
        'errorCode' in error &&
        error.errorCode === ACCOUNT_CHANGED
    )
}

export async function requireCurrentAccountAccessToken(
    auth: Pick<AppAuthServiceInterface, 'getCurrentSession'>,
    userId: string,
): Promise<string> {
    const session = await auth.getCurrentSession({ userId })
    if (!session?.accessToken) throw new AccountChangedError()
    return session.accessToken
}
