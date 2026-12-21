import type { SharingInviteServiceInterface } from './index'

export class InstanceAuthSharingInviteService implements SharingInviteServiceInterface {
    constructor(
        private readonly request: (
            path: string,
            options: {
                method: 'POST'
                body: { email: string; create_user: true }
            },
        ) => Promise<unknown>,
    ) {}

    async sendInviteSignInOtp(params: {
        email: string
        emailRedirectTo: string
    }): Promise<void> {
        const redirect = new URLSearchParams({
            redirect_to: params.emailRedirectTo,
        })
        await this.request(`otp?${redirect}`, {
            method: 'POST',
            body: { email: params.email, create_user: true },
        })
    }
}
