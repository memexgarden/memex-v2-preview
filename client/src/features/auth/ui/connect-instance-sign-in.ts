import { parseConnectInstanceSearch } from '@app/common/features/memex-services/contracts'
import type { ConnectInstanceApprovalBackgroundRemoteInterface } from '@/features/auth/background/connect-instance-approval-background'
import type { AuthPageProps } from '@/features/auth/ui'

type AuthService = AuthPageProps['authService']

/**
 * Approves the instance of a connect page before a sign-in runs: the page asks
 * "Continue as" as soon as the session exists, and an OAuth sign-in leaves the
 * page. A sign-in that fails takes the approval back. The calls stay Promises,
 * because the auth page's `authService` contract takes them.
 */
export function withConnectInstanceApproval(
    approval: ConnectInstanceApprovalBackgroundRemoteInterface | undefined,
    authService: AuthService,
): AuthService {
    if (!approval) return authService
    const approving =
        <Args extends unknown[], Result>(
            signIn: (...args: Args) => Promise<Result>,
        ) =>
        (...args: Args): Promise<Result> => {
            const request = parseConnectInstanceSearch(window.location.search)
            if (!request || request === 'invalid') return signIn(...args)
            approval.approve(request)
            return signIn(...args).catch((error: unknown) => {
                approval.revoke(request)
                throw error
            })
        }
    return {
        ...authService,
        authWithEmailAndPassword: approving(
            authService.authWithEmailAndPassword,
        ),
        signInWithOAuth: approving(authService.signInWithOAuth),
    }
}
