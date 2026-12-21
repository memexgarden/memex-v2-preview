import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import type { AppDependencies } from '~/setup/types'
import { getJwtSubject } from '~/utils/jwt'

export interface GlobalUIAuthState {
    nativeAuthSessionState: TaskState
    nativeAuthSessionError: string | null
    currentUserId: string | null
    hasAuthSession: boolean | null
    currentAuthSession: AuthSessionPayload | null
    remainingUsageBalanceMicros: number | null
    count: number
}

export interface AuthLogicPluginDependencies {
    services: Pick<AppDependencies['services'], 'errorHandling' | 'revenuecat'>
    background: Pick<AppDependencies['background'], 'auth'>
}

export class AuthLogicPlugin extends LogicPlugin<
    AuthLogicPluginDependencies,
    GlobalUIAuthState
> {
    private nativeSessionRevision = 0
    private nativeAuthSessionRequest: Promise<void> | null = null

    constructor(deps: AuthLogicPluginDependencies) {
        super({
            deps,
            initialState: {
                nativeAuthSessionState: 'pristine',
                nativeAuthSessionError: null,
                currentUserId: null,
                hasAuthSession: null,
                currentAuthSession: null,
                remainingUsageBalanceMicros: null,
                count: 0,
            },
        })
    }

    loadNativeAuthSession = async () => {
        if (this.nativeSessionRevision > 0) {
            return
        }
        if (this.nativeAuthSessionRequest) {
            return this.nativeAuthSessionRequest
        }
        const revision = this.nativeSessionRevision
        this.nativeAuthSessionRequest = this.executeTask(
            'nativeAuthSession',
            async () => {
                try {
                    const session =
                        await this.deps.background.auth.getAuthSession()
                    if (
                        this.signal.aborted ||
                        revision !== this.nativeSessionRevision
                    ) {
                        return
                    }
                    this.applyNativeAuthSession(session)
                } catch (error) {
                    if (!this.signal.aborted) {
                        this.deps.services.errorHandling.captureError(error, {
                            context: 'Failed to load native auth session',
                            errorClass: 'yellow',
                        })
                        if (revision === this.nativeSessionRevision) {
                            this.applyNativeAuthSession(null)
                        }
                    }
                    throw error
                }
            },
        ).finally(() => {
            this.nativeAuthSessionRequest = null
        })
        return this.nativeAuthSessionRequest
    }

    private applyNativeAuthSession(session: AuthSessionPayload | null) {
        const currentUserId = session
            ? getJwtSubject(session.accessToken)
            : null
        this.setState({
            currentAuthSession: session,
            hasAuthSession: session != null,
            currentUserId,
            remainingUsageBalanceMicros:
                currentUserId === this.state.currentUserId
                    ? this.state.remainingUsageBalanceMicros
                    : null,
        })
    }

    setNativeAuthSession = (session: AuthSessionPayload | null) => {
        this.nativeSessionRevision += 1
        this.applyNativeAuthSession(session)

        void this.deps.background.auth
            .setAuthSession(session)
            .catch((error) => {
                this.deps.services.errorHandling.captureError(error, {
                    context: 'Failed to persist native auth session',
                    errorClass: 'yellow',
                })
            })
    }

    setWebAuthState = async (params: {
        hasAuthSession: boolean
        userId?: string | null
        remainingUsageBalanceMicros?: number | null
    }) => {
        const nativeSession = this.state.currentAuthSession
        const hasNativeAuthSession = nativeSession != null
        const currentUserId = nativeSession
            ? getJwtSubject(nativeSession.accessToken)
            : (params.userId ?? null)
        this.setState({
            hasAuthSession: params.hasAuthSession || hasNativeAuthSession,
            currentUserId,
            remainingUsageBalanceMicros:
                params.userId === currentUserId &&
                typeof params.remainingUsageBalanceMicros === 'number'
                    ? params.remainingUsageBalanceMicros
                    : null,
        })

        if (!params.hasAuthSession || currentUserId != null) {
            await this.deps.services.revenuecat
                .syncUser(currentUserId)
                .catch(() => undefined)
        }

        if (!params.hasAuthSession && !hasNativeAuthSession) {
            this.deps.services.errorHandling.setUser(null)
        }
    }

    incrementCount = () => {
        this.setState({ count: this.state.count + 1 })
    }
}
