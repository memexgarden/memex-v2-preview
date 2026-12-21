import { Logic } from '@app/common/features/core/logic/logic'
import type {
    AvatarMediaEntry,
    BannerMediaEntry,
    ImageMediaEntry,
    TweetContentEntity,
    TwitterProfileContentEntity,
    TwitterProfileMediaEntry,
} from '@app/common/features/page-interactions/types'
import type {
    PrefetchedXPost,
    PrefetchedXProfile,
    SaveContentProvider,
} from '@app/common/features/page-interactions/cloud-functions/types'
import {
    X_DEVELOPER_CREDENTIAL_FIELDS,
    createEmptyXDeveloperCredentials,
} from '@app/common/features/twitter/x-developer-credentials'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { normalizeTwitterHandle } from '@app/common/utils/twitter/normalize-twitter-handle'
import type { BackendLogicProps } from '../../../functions/types'
import type { ContentEntityPersistence } from '../../page-interactions/types'
import { getErrorMessage } from '../../../functions/utils/error-message'
import { normalizeOfficialXApiTweetPayload } from '../services/normalize-official-x-api-payload'
import type {
    ManageXDeveloperCredentialsInput,
    ManageXDeveloperCredentialsOutput,
    TweetSaveData,
} from '../types'
import { getTwitterMediaAssetPath } from '../utils/image-assets'
import {
    extractQuotedTweetExternalId,
    parseTweetPayload,
} from '../utils/parse-tweet-payload'
import {
    resolveUserXApiAccess,
    verifyXOwnKeys,
} from '../utils/user-x-api-access'

type TwitterLogicProps = BackendLogicProps<
    'twitter' | 'twitterCredentials',
    'twitter' | 'xOwnKeys' | 'logger'
> & {
    pageInteractions: Pick<ContentEntityPersistence, 'saveContentEntity'>
}

// Bulk-imported profiles carry an avatar description so enrichment skips AI
// image analysis, which would otherwise run for every imported account.
function buildPrefetchedTwitterProfile(
    profile: PrefetchedXProfile,
): TwitterProfileContentEntity {
    const externalId = normalizeTwitterHandle(profile.username)
    if (!externalId) {
        throw new Error(
            'Twitter profile payload produced an invalid external id',
        )
    }

    const now = Date.now()
    return {
        id: generateUUID(),
        type: 'twitterProfile',
        external_id: externalId,
        author_name: profile.name,
        author_handle: profile.username,
        author_id: profile.id,
        description: profile.description ?? '',
        url: `https://x.com/${externalId}`,
        media: profile.profileImageUrl
            ? [
                  {
                      type: 'avatar',
                      original_url: profile.profileImageUrl,
                      description: `Profile picture of @${profile.username}`,
                  },
              ]
            : [],
        created_at: now,
        updated_at: now,
    }
}

export class TwitterLogic extends Logic<
    TwitterLogicProps,
    Record<string, never>
> {
    constructor(deps: TwitterLogicProps) {
        super({ deps, initialState: {} })
    }

    async fetchTweet(
        tweetId: string,
        userId: string | null,
    ): Promise<TweetContentEntity> {
        try {
            const { entity: tweetEntity } = await this.getTweetSaveData({
                tweetId,
                userId,
            })
            await this.deps.pageInteractions.saveContentEntity({
                data: tweetEntity,
                userId: userId!,
            })
            return tweetEntity
        } catch (error) {
            this.deps.services.logger.error('Error fetching tweet', { error })
            throw new Error('Failed to fetch tweet data')
        }
    }

    async getXDeveloperCredentials(
        userId: string | null,
    ): Promise<ManageXDeveloperCredentialsOutput> {
        if (!userId) {
            throw new Error('Authentication is required')
        }

        return {
            credential:
                await this.deps.storage.twitterCredentials.getCredentialStatus(
                    userId,
                ),
        }
    }

    // The like listener must be removed with the old keys and then registered
    // with whichever keys apply after the change.
    async changeXDeveloperCredentials({
        input,
        userId,
        listener,
    }: {
        input: Exclude<ManageXDeveloperCredentialsInput, { action: 'get' }>
        userId: string
        listener: {
            beforeOwnKeysChange(userId: string): Promise<void>
            afterOwnKeysChange(userId: string): Promise<void>
        }
    }): Promise<ManageXDeveloperCredentialsOutput> {
        await listener.beforeOwnKeysChange(userId)
        let result: ManageXDeveloperCredentialsOutput
        try {
            result = await this.writeXDeveloperCredentials(input, userId)
        } catch (credentialError) {
            try {
                await listener.afterOwnKeysChange(userId)
            } catch (syncError) {
                throw new AggregateError(
                    [credentialError, syncError],
                    await getErrorMessage(credentialError),
                )
            }
            throw credentialError
        }
        await listener.afterOwnKeysChange(userId)
        return result
    }

    private async writeXDeveloperCredentials(
        input: Exclude<ManageXDeveloperCredentialsInput, { action: 'get' }>,
        userId: string,
    ): Promise<ManageXDeveloperCredentialsOutput> {
        const storage = this.deps.storage.twitterCredentials
        if (input.action === 'remove') {
            await storage.removeCredentials(userId)
            return {
                credential: await storage.getCredentialStatus(userId),
            }
        }

        const current = await storage.getCredentialsForDispatch(userId)
        const credentials = {
            ...(current.credentials ?? createEmptyXDeveloperCredentials()),
        }
        for (const field of X_DEVELOPER_CREDENTIAL_FIELDS) {
            const nextValue = input.credentials[field]
            if (nextValue != null) {
                credentials[field] = nextValue.trim()
            }
        }

        // Once saved, every X request for this user runs on these keys, so
        // they are checked against X before they are stored.
        await verifyXOwnKeys(credentials, this.deps.services.xOwnKeys)

        return {
            credential: await storage.saveCredentials({
                userId,
                credentials,
            }),
        }
    }

    private async fetchTweetPayload(
        tweetId: string,
        userId: string | null,
        provider?: SaveContentProvider,
    ): Promise<unknown> {
        const access = await resolveUserXApiAccess({
            twitterCredentials: this.deps.storage.twitterCredentials,
            xOwnKeys: this.deps.services.xOwnKeys,
            userId,
        })
        return this.deps.services.twitter.fetchTweet(
            tweetId,
            access.source === 'own_keys'
                ? { bearerToken: access.keys.bearerToken }
                : { provider },
        )
    }

    async getTweetSaveData({
        tweetId,
        userId,
        provider,
        prefetchedXPost,
    }: {
        tweetId: string
        userId: string | null
        provider?: SaveContentProvider
        prefetchedXPost?: PrefetchedXPost
    }): Promise<TweetSaveData> {
        const twitterPayload = prefetchedXPost
            ? normalizeOfficialXApiTweetPayload(prefetchedXPost, tweetId)
            : await this.fetchTweetPayload(tweetId, userId, provider)
        const parsed = parseTweetPayload(twitterPayload, tweetId)
        const quotedTweetExternalId =
            extractQuotedTweetExternalId(twitterPayload)
        const now = Date.now()

        return {
            entity: {
                id: generateUUID(),
                title: parsed.title,
                text: parsed.text,
                author_id: parsed.author_id,
                author_name: parsed.author_name,
                author_handle: parsed.author_handle,
                author_profile_image_url: parsed.author_profile_image_url,
                author_verified: parsed.author_verified,
                author_verified_type: parsed.author_verified_type,
                quote_tweet: parsed.quote_tweet,
                published_at: parsed.published_at,
                save_type: parsed.save_type,
                media: parsed.media,
                links: parsed.links,
                type: 'twitter',
                external_id: tweetId,
                created_at: now,
                updated_at: now,
            },
            quotedTweetExternalId,
        }
    }

    async getTwitterProfileData({
        username,
        userId,
        provider,
        prefetchedXProfile,
    }: {
        username: string
        userId: string | null
        provider?: SaveContentProvider
        prefetchedXProfile?: PrefetchedXProfile
    }): Promise<TwitterProfileContentEntity> {
        if (prefetchedXProfile) {
            return buildPrefetchedTwitterProfile(prefetchedXProfile)
        }

        const access = await resolveUserXApiAccess({
            twitterCredentials: this.deps.storage.twitterCredentials,
            xOwnKeys: this.deps.services.xOwnKeys,
            userId,
        })
        const profile =
            await this.deps.services.twitter.fetchPublicXUserProfileByUsername(
                username,
                access.source === 'own_keys'
                    ? { bearerToken: access.keys.bearerToken }
                    : { provider },
            )
        const externalId =
            normalizeTwitterHandle(profile.username) ??
            normalizeTwitterHandle(username)

        if (!externalId) {
            throw new Error(
                'Twitter profile payload produced an invalid external id',
            )
        }
        if (!profile.name) {
            throw new Error('Twitter profile payload missing author name')
        }
        if (!profile.id) {
            throw new Error('Twitter profile payload missing author id')
        }

        const media: TwitterProfileMediaEntry[] = []
        if (profile.profileImageUrl) {
            media.push({
                type: 'avatar',
                original_url: profile.profileImageUrl,
            })
        }
        if (profile.profileBannerUrl) {
            media.push({
                type: 'banner',
                original_url: profile.profileBannerUrl,
            })
        }

        const now = Date.now()

        return {
            id: generateUUID(),
            type: 'twitterProfile',
            external_id: externalId,
            author_name: profile.name,
            author_handle: profile.username ?? externalId,
            author_id: profile.id,
            description: (profile.bioLinks ?? []).reduce(
                (description, link) =>
                    description.split(link.short_url).join(link.expanded_url),
                profile.description ?? '',
            ),
            ...(profile.bioLinks?.length
                ? { bio_links: profile.bioLinks }
                : {}),
            url: `https://x.com/${externalId}`,
            media,
            created_at: now,
            updated_at: now,
        }
    }

    async hasTwitterImageAsset(params: { assetId: string }): Promise<boolean> {
        return this.deps.storage.twitter.hasImageAsset(
            `images/${getTwitterMediaAssetPath(params.assetId)}`,
        )
    }

    async uploadTwitterImageAsset(params: {
        media: ImageMediaEntry
    }): Promise<{ bytes: Uint8Array; contentType: string }> {
        if (!params.media.asset_id?.trim()) {
            throw new Error('Twitter image media asset_id is required')
        }
        if (!params.media.original_url?.trim()) {
            throw new Error('Twitter image media original_url is required')
        }

        const asset = await this.deps.services.twitter.fetchRemoteImageAsset(
            params.media.original_url,
        )
        await this.deps.storage.twitter.uploadImageAsset({
            objectPath: `images/${getTwitterMediaAssetPath(params.media.asset_id)}`,
            bytes: asset.bytes,
            contentType: asset.contentType,
        })

        return asset
    }

    async uploadTwitterProfileImageAsset(params: {
        media: AvatarMediaEntry | BannerMediaEntry
        assetPath: string
    }): Promise<{ bytes: Uint8Array; contentType: string }> {
        if (!params.media.original_url?.trim()) {
            throw new Error('Twitter profile media original_url is required')
        }

        const asset = await this.deps.services.twitter.fetchRemoteImageAsset(
            params.media.original_url,
        )
        await this.deps.storage.twitter.uploadImageAsset({
            objectPath: `images/${params.assetPath}`,
            bytes: asset.bytes,
            contentType: asset.contentType,
        })

        return asset
    }
}
