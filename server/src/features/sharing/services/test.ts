import type { SharingInviteServiceInterface } from './index'
import type { BackendDatabaseClient } from '~/types/database'

export type TestSharingInviteServiceOptions = {
    sendInviteSignInOtp?: (params: {
        db: BackendDatabaseClient
        email: string
        emailRedirectTo: string
    }) => Promise<void>
}

export class TestSharingInviteService implements SharingInviteServiceInterface {
    constructor(private options: TestSharingInviteServiceOptions = {}) {}

    async sendInviteSignInOtp(params: {
        db: BackendDatabaseClient
        email: string
        emailRedirectTo: string
    }): Promise<void> {
        if (this.options.sendInviteSignInOtp) {
            await this.options.sendInviteSignInOtp({
                db: params.db,
                email: params.email,
                emailRedirectTo: params.emailRedirectTo,
            })
        }
    }
}
