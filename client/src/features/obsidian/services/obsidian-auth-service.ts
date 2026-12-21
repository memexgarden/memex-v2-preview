import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import type {
    MemexAuthSessionClient,
    MemexAuthTokens,
} from '@/features/auth/types'

export interface ObsidianAuthServiceInterface {
    restoreSession(session: AuthSessionPayload): Promise<void>
    getSession(): Promise<AuthSessionPayload | null>
    onSessionChanged(
        callback: (session: AuthSessionPayload | null) => void,
    ): () => void
}

export class ObsidianAuthService implements ObsidianAuthServiceInterface {
    constructor(
        private readonly deps: {
            auth: MemexAuthSessionClient
            toAuthSessionPayload(session: MemexAuthTokens): AuthSessionPayload
        },
    ) {}

    async restoreSession(session: AuthSessionPayload): Promise<void> {
        await this.deps.auth.restoreSession({
            access_token: session.accessToken,
            refresh_token: session.refreshToken,
        })
    }

    async getSession(): Promise<AuthSessionPayload | null> {
        const session = await this.deps.auth.getSession()
        return session ? this.deps.toAuthSessionPayload(session) : null
    }

    onSessionChanged(
        callback: (session: AuthSessionPayload | null) => void,
    ): () => void {
        return this.deps.auth.subscribe((session) =>
            callback(session ? this.deps.toAuthSessionPayload(session) : null),
        )
    }
}
