import { normalizeBannerMimeType } from '../utils/user-image-mime-type'
import type { UsersServiceInterface, UsersRemoteImage } from './types'

export class UsersService implements UsersServiceInterface {
    constructor(private readonly fetchFn: typeof fetch) {}

    async unlinkAuthIdentity(params: {
        apiUrl: string
        identityId: string
        accessToken: string
        apiKey: string
    }): Promise<void> {
        const response = await this.fetchFn(
            `${params.apiUrl}/api/v1/auth/user/identities/${encodeURIComponent(
                params.identityId,
            )}`,
            {
                method: 'DELETE',
                headers: {
                    Authorization: `Bearer ${params.accessToken}`,
                    'x-memex-key': params.apiKey,
                },
            },
        )

        if (!response.ok) {
            const errorText = await response.text()
            throw new Error(
                `Failed to unlink X identity ${params.identityId} (status ${response.status}): ${errorText}`,
            )
        }
    }

    async fetchRemoteXAvatarImage(
        profileImageUrl: string,
    ): Promise<UsersRemoteImage> {
        const response = await this.fetchFn(profileImageUrl)
        if (!response.ok) {
            throw new Error(
                `Failed to fetch X avatar image: ${response.status}`,
            )
        }

        return {
            bytes: await response.arrayBuffer(),
            mimeType:
                response.headers.get('content-type')?.split(';')[0]?.trim() ??
                'image/jpeg',
        }
    }

    async fetchRemoteXBannerImage(
        bannerUrl: string,
    ): Promise<UsersRemoteImage> {
        const response = await this.fetchFn(bannerUrl, {
            headers: {
                Accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
            },
        })
        if (!response.ok) {
            throw new Error(
                `Failed to fetch X banner image: ${response.status}`,
            )
        }

        return {
            bytes: await response.arrayBuffer(),
            mimeType: normalizeBannerMimeType(
                response.headers.get('content-type'),
            ),
        }
    }
}
