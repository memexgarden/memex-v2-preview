import type { AppAuthServiceInterface } from '@/features/auth/services/types'
import type { CloudFunctionsServiceInterface } from '@app/common/features/cloud-functions/services/types'
import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import { parseLandingDemoSessionResponse } from '../session'

export class LandingDemoSessionBackground {
    constructor(
        private readonly deps: {
            auth: AppAuthServiceInterface
            cloudFunctions: CloudFunctionsServiceInterface
        },
    ) {}

    async fetchSession(slug: string): Promise<AuthSessionPayload> {
        const response = await this.deps.cloudFunctions.callFunction(
            'create-landing-demo-session',
            { slug },
        )
        return parseLandingDemoSessionResponse(response)
    }

    async installSession(params: {
        slug: string
        session?: AuthSessionPayload
    }): Promise<AuthSessionPayload> {
        const session = params.session ?? (await this.fetchSession(params.slug))
        await this.deps.auth.restoreSession(session)
        return session
    }
}
