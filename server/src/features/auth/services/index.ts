import type { AdminUserAttributes, User } from '@supabase/supabase-js'
import type { JwtPayload } from 'jsonwebtoken'
import { z } from 'zod'
import {
    asInstanceAuthError,
    createInstanceAuthRequest,
    instanceAuthUser,
    type InstanceAuthError,
} from './instance-auth'
import { verifyAccessTokenClaimsLocally } from './local-token-verification'

export type AuthAdminUserResult = {
    user: User | null
    error: InstanceAuthError | null
}

export type AuthAdminAccessTokenClaimsResult = {
    userId: string | null
    claims: JwtPayload | null
    error: Error | null
}

export type AuthAdminUsersPage = {
    users: User[]
    page: number
    totalPages: number | null
    error: InstanceAuthError | null
}

export interface AuthAdminServiceInterface {
    listUsers(options?: {
        page?: number
        perPage?: number
    }): Promise<AuthAdminUsersPage>
    deleteUser(userId: string): Promise<void>
    getUserForAccessToken(accessToken: string): Promise<AuthAdminUserResult>
    verifyAccessTokenClaims?(
        accessToken: string,
    ): Promise<AuthAdminAccessTokenClaimsResult>
    getUserById(userId: string): Promise<AuthAdminUserResult>
    updateUserById(
        userId: string,
        attributes: AdminUserAttributes,
    ): Promise<AuthAdminUserResult>
    createUser(attributes: {
        email: string
        emailConfirm: boolean
        password?: string
        userMetadata?: Record<string, unknown>
    }): Promise<AuthAdminUserResult>
}

export class AuthAdminService implements AuthAdminServiceInterface {
    private readonly request: ReturnType<typeof createInstanceAuthRequest>

    constructor(fetch?: typeof globalThis.fetch) {
        this.request = createInstanceAuthRequest({ fetch })
    }

    private async requestUser(
        path: string,
        options?: Parameters<typeof this.request>[1],
    ): Promise<AuthAdminUserResult> {
        try {
            const response = await this.request(path, options)
            const { user } = authUserResponse.parse(response)
            return { user, error: null }
        } catch (error) {
            return { user: null, error: asInstanceAuthError(error) }
        }
    }

    async listUsers(options?: {
        page?: number
        perPage?: number
    }): Promise<AuthAdminUsersPage> {
        const query = new URLSearchParams()
        if (options?.page !== undefined) query.set('page', String(options.page))
        if (options?.perPage !== undefined)
            query.set('per_page', String(options.perPage))
        const page = options?.page ?? 1
        try {
            const data = authUsersResponse.parse(
                await this.request(`admin/users?${query}`),
            )
            return {
                users: data.users,
                page: data.page ?? page,
                totalPages: data.total_pages ?? null,
                error: null,
            }
        } catch (error) {
            return {
                users: [],
                page,
                totalPages: null,
                error: asInstanceAuthError(error),
            }
        }
    }

    async deleteUser(userId: string): Promise<void> {
        await this.request(`admin/users/${encodeURIComponent(userId)}`, {
            method: 'DELETE',
        })
    }

    async getUserForAccessToken(
        accessToken: string,
    ): Promise<AuthAdminUserResult> {
        return this.requestUser('user', { accessToken })
    }

    async verifyAccessTokenClaims(
        accessToken: string,
    ): Promise<AuthAdminAccessTokenClaimsResult> {
        return verifyAccessTokenClaimsLocally(accessToken)
    }

    async getUserById(userId: string): Promise<AuthAdminUserResult> {
        return this.requestUser(`admin/users/${encodeURIComponent(userId)}`)
    }

    async updateUserById(
        userId: string,
        attributes: AdminUserAttributes,
    ): Promise<AuthAdminUserResult> {
        return this.requestUser(`admin/users/${encodeURIComponent(userId)}`, {
            method: 'PUT',
            body: attributes,
        })
    }

    async createUser(attributes: {
        email: string
        emailConfirm: boolean
        password?: string
        userMetadata?: Record<string, unknown>
    }): Promise<AuthAdminUserResult> {
        return this.requestUser('admin/users', {
            method: 'POST',
            body: {
                email: attributes.email,
                email_confirm: attributes.emailConfirm,
                user_metadata: attributes.userMetadata,
                ...(attributes.password
                    ? { password: attributes.password }
                    : {}),
            },
        })
    }
}

const authUserResponse = z.union([
    instanceAuthUser.transform((user) => ({ user })),
    z.object({ user: instanceAuthUser }),
])

const authUsersResponse = z.object({
    users: z.array(instanceAuthUser),
    page: z.number().int().optional(),
    total_pages: z.number().int().optional(),
})

export type SignupAvatarAsset = {
    bytes: Uint8Array
    contentType: string
}

export type GoogleProviderTokenRefresh = {
    accessToken: string
    refreshToken?: string
}

export interface AuthServiceInterface {
    fetchSignupAvatar(sourceUrl: string): Promise<SignupAvatarAsset>
    refreshGoogleProviderToken(
        refreshToken: string,
    ): Promise<GoogleProviderTokenRefresh>
}

const SIGNUP_AVATAR_REQUEST_HEADERS = {
    'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
}

function normalizeImageContentType(contentType: string | null): string | null {
    const normalizedContentType = contentType
        ?.split(';')[0]
        ?.trim()
        .toLowerCase()

    if (normalizedContentType === 'image/png') {
        return 'image/png'
    }
    if (
        normalizedContentType === 'image/jpeg' ||
        normalizedContentType === 'image/jpg'
    ) {
        return 'image/jpeg'
    }
    if (normalizedContentType === 'image/webp') {
        return 'image/webp'
    }
    if (normalizedContentType === 'image/gif') {
        return 'image/gif'
    }

    return null
}

export class AuthService implements AuthServiceInterface {
    constructor(
        private readonly fetchFn: typeof fetch,
        private readonly googleOAuthConfig: {
            clientId: string
            clientSecret: string
        } = { clientId: '', clientSecret: '' },
    ) {}

    async refreshGoogleProviderToken(
        refreshToken: string,
    ): Promise<GoogleProviderTokenRefresh> {
        const clientId = this.googleOAuthConfig.clientId.trim()
        const clientSecret = this.googleOAuthConfig.clientSecret.trim()
        if (!clientId || !clientSecret) {
            throw new Error(
                'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required for YouTube subscription sync',
            )
        }

        const response = await this.fetchFn(
            'https://oauth2.googleapis.com/token',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: new URLSearchParams({
                    client_id: clientId,
                    client_secret: clientSecret,
                    grant_type: 'refresh_token',
                    refresh_token: refreshToken,
                }),
            },
        )
        const body = (await response.json().catch(() => null)) as {
            access_token?: unknown
            refresh_token?: unknown
            error?: unknown
            error_description?: unknown
        } | null
        if (!response.ok || typeof body?.access_token !== 'string') {
            const reason =
                typeof body?.error_description === 'string'
                    ? body.error_description
                    : typeof body?.error === 'string'
                      ? body.error
                      : `HTTP ${response.status}`
            throw new Error(`Google OAuth token refresh failed: ${reason}`)
        }

        return {
            accessToken: body.access_token,
            ...(typeof body.refresh_token === 'string'
                ? { refreshToken: body.refresh_token }
                : {}),
        }
    }

    async fetchSignupAvatar(sourceUrl: string): Promise<SignupAvatarAsset> {
        const response = await this.fetchFn(sourceUrl, {
            headers: SIGNUP_AVATAR_REQUEST_HEADERS,
        })

        if (!response.ok) {
            throw new Error(`Failed to fetch signup avatar: ${response.status}`)
        }

        const rawContentType = response.headers.get('content-type')
        const contentType = normalizeImageContentType(rawContentType)
        if (!contentType) {
            throw new Error(
                `Unsupported signup avatar content type: ${rawContentType ?? 'unknown'}`,
            )
        }

        const bytes = new Uint8Array(await response.arrayBuffer())
        if (bytes.length === 0) {
            throw new Error('Signup avatar response was empty')
        }

        return { bytes, contentType }
    }
}
