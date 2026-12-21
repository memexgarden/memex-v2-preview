import type { AuthSessionPayload } from '@app/common/features/auth/services/types'

export interface AuthBackgroundRemoteInterface {
    getAuthSession(): Promise<AuthSessionPayload | null>
    setAuthSession(session: AuthSessionPayload | null): Promise<void>
}
