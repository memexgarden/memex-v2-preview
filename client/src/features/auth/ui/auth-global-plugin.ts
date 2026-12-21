import type { TaskState } from '@app/common/features/core/logic/logic'
import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import { LatestRequest } from '@app/common/features/cancellation/latest-request'
import type { AuthUser } from '@app/common/features/auth/services/types'
import { createReader } from '@/features/core/logic/global-reader'
import type { App } from '@/features/core/types'

interface AuthState {
    isSignedIn: boolean
    userId: string | null
    loadSessionState: TaskState
    loadSessionError: string | null
}

// The auth service owns the session read. Release this caller on an auth
// event or cleanup without stopping the shared read.
function waitForCurrentUser(
    read: Promise<AuthUser | null>,
    signal: AbortSignal,
): Promise<AuthUser | null | undefined> {
    return new Promise((resolve, reject) => {
        const onAbort = () => resolve(undefined)
        if (signal.aborted) onAbort()
        else signal.addEventListener('abort', onAbort, { once: true })
        void read.then(resolve, reject).finally(() => {
            signal.removeEventListener('abort', onAbort)
        })
    })
}

/**
 * The `auth` plugin of GlobalLogic: who is signed in, from Memex's auth
 * service. GlobalLogic resets the other plugins when `userId` changes.
 * `BaseLogic` still holds the user document; this plugin holds only the
 * session's identity.
 */
export class AuthGlobalPlugin extends LogicPlugin<App, AuthState> {
    readonly reader = createReader(this)

    constructor(deps: App) {
        super({
            deps,
            initialState: {
                isSignedIn: false,
                userId: null,
                loadSessionState: 'pristine',
                loadSessionError: null,
            },
        })
    }

    protected override async onInitialize(): Promise<void> {
        const auth = this.deps.services.auth
        // A public composition has no auth runtime, so nobody is signed in.
        if (!auth) {
            this.setState({ loadSessionState: 'success' })
            return
        }

        const runSignal = this.signal
        const sessionChecks = new LatestRequest(runSignal)
        const requestSignal = sessionChecks.start()
        this.registerCleanup(
            auth.onAuthStateChanged((user) => {
                if (runSignal.aborted) {
                    return
                }
                sessionChecks.cancel()
                this.applyUser(user)
            }),
        )

        await this.executeTask('loadSession', async () => {
            if (requestSignal.aborted) return
            try {
                const user = await waitForCurrentUser(
                    auth.getCurrentUser(),
                    requestSignal,
                )
                if (requestSignal.aborted || user === undefined) return
                this.applyUser(user)
            } catch (error) {
                if (requestSignal.aborted) return
                this.reportLoadSessionError(error)
                throw error
            }
        })
    }

    private applyUser(user: AuthUser | null): void {
        this.setState({ isSignedIn: user != null, userId: user?.uid ?? null })
    }

    private reportLoadSessionError(error: unknown): void {
        const errorHandling = this.deps.api.background?.errorHandling
        if (errorHandling) {
            errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'auth-global-plugin:load-session',
                    errorClass: 'yellow',
                },
            })
            return
        }
        this.deps.services.logger.error('auth-global-plugin:load-session', {
            error,
        })
    }
}
