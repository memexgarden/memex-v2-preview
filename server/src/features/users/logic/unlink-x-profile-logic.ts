import type { UnlinkXProfileOutput } from '@app/common/features/users/cloud-functions/types'
import type { BackendStorageModules } from '~/storage/types'
import type { BackendServicesModules } from '~/services/types'

type AuthIdentity = {
    id?: string
    identity_id?: string
    provider?: string
}

function getBearerToken(request: Request): string {
    const authorization = request.headers.get('authorization')?.trim() ?? ''
    const match = authorization.match(/^Bearer\s+(.+)$/i)
    if (!match?.[1]?.trim()) {
        throw new Error('Missing user authorization token')
    }
    return match[1].trim()
}

function getApiKey(request: Request, accessToken: string): string {
    return request.headers.get('x-memex-key')?.trim() || accessToken
}

function getIdentityId(identity: AuthIdentity): string | null {
    const identityId = identity.identity_id ?? identity.id
    return typeof identityId === 'string' && identityId.trim().length > 0
        ? identityId.trim()
        : null
}

function isXIdentity(identity: AuthIdentity): boolean {
    return identity.provider === 'x' || identity.provider === 'twitter'
}

export class UnlinkXProfileLogic {
    constructor(
        private readonly deps: {
            storage: Pick<BackendStorageModules, 'user'>
            services: Pick<BackendServicesModules, 'authAdmin' | 'users'>
        },
    ) {}

    async execute({
        userId,
        request,
        getApiUrl,
    }: {
        userId: string | null
        request: Request
        getApiUrl: () => string
    }): Promise<UnlinkXProfileOutput> {
        const { storage, services } = this.deps
        if (!userId) {
            throw new Error('User must be authenticated')
        }

        const accessToken = getBearerToken(request)
        const apiKey = getApiKey(request, accessToken)
        const { user, error } = await services.authAdmin.getUserById(userId)
        if (error) {
            throw error
        }

        const identityIds = ((user?.identities ?? []) as AuthIdentity[])
            .filter(isXIdentity)
            .map(getIdentityId)
            .filter((identityId): identityId is string => identityId != null)

        for (const identityId of identityIds) {
            await services.users.unlinkAuthIdentity({
                apiUrl: getApiUrl(),
                identityId,
                accessToken,
                apiKey,
            })
        }

        await storage.user.updateUser(userId, {
            twitterHandle: null,
            twitterUserId: null,
            twitterProfile: {
                handle: null,
                displayName: null,
                userId: null,
                bio: null,
                profilePictureUrl: null,
            },
        })

        return {
            unlinkedIdentityIds: identityIds,
        }
    }
}
