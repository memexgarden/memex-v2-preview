import type { BackendDatabaseClient } from '~/types/database'

export interface SharingInviteServiceInterface {
    sendInviteSignInOtp(params: {
        db: BackendDatabaseClient
        email: string
        emailRedirectTo: string
    }): Promise<void>
}
