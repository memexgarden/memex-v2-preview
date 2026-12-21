import Icon from '@/features/icons/icon'
import type { ResultCardLogic } from '../result-cards/logic'
import { ExtUIContextType } from '@/ui-scripts/types'
import type { RuntimeConfig } from '@app/common/services/runtime-config'
import { TwitterProfileContentEntity } from '@app/common/features/page-interactions/types'
import type { MouseEventHandler } from 'react'
import { Button } from '@/features/core/ui/coss/button'
import {
    Card,
    CardHeader,
    CardPanel,
    CardTitle,
} from '@/features/core/ui/coss/card'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { normalizeSocialAccountHandle } from '@app/common/features/social/utils/profile-assets'
import { getPublicAssetUrl } from '@/utils/image-url'
import { SocialAuthorHeader } from './social-author-header'
const getTwitterLegacyAvatarUrl = (
    authorHandle: string | null | undefined,
    runtimeConfig: RuntimeConfig,
): string | undefined => {
    const normalizedHandle = normalizeSocialAccountHandle(authorHandle)
    if (!normalizedHandle) {
        return undefined
    }
    return getPublicAssetUrl(
        {
            path: `images/avatars/twitter/${normalizedHandle}`,
        },
        runtimeConfig,
    )
}
const getTwitterProfileAvatarUrl = (
    entity: TwitterProfileContentEntity,
    runtimeConfig: RuntimeConfig,
): string =>
    getPublicAssetUrl(
        {
            path: `images/avatars/twitter-profile/${entity.id}`,
        },
        runtimeConfig,
    )
export const TwitterProfileClaimCard = ({
    entity,
    query = '',
    shouldResolveImages,
    logic: _logic,
    onClaim,
    isClaiming = false,
    bgModules,
    runtimeConfig,
}: {
    entity: TwitterProfileContentEntity
    query?: string
    shouldResolveImages?: boolean
    logic?: ResultCardLogic
    onClaim?: MouseEventHandler
    isClaiming?: boolean
    bgModules?: ExtUIContextType['bgModules']
    runtimeConfig: RuntimeConfig
}) => {
    const media = Array.isArray(entity.media) ? entity.media : []
    const avatarEntry = media.find((mediaEntry) => mediaEntry.type === 'avatar')
    const avatarUrl = getTwitterProfileAvatarUrl(entity, runtimeConfig)
    return (
        <Card className="wrap-normal w-full box-border">
            <CardHeader>
                <CardTitle render={<h3 />}>{'Is this you?'}</CardTitle>
            </CardHeader>
            <CardPanel>
                <div
                    className={cn(
                        'flex items-center justify-between gap-4 w-full max-md:flex-col max-md:items-stretch',
                    )}
                >
                    <div className={cn('flex-1 min-w-0')}>
                        <SocialAuthorHeader
                            isAuthorImageLoading={false}
                            authorImageUrl={avatarUrl}
                            authorImageFallbackUrl={getTwitterLegacyAvatarUrl(
                                entity.author_handle,
                                runtimeConfig,
                            )}
                            authorImageFallbackUrls={[
                                avatarEntry?.original_url,
                            ].filter((url): url is string => url != null)}
                            authorName={
                                entity.author_name || entity.author_handle
                            }
                            authorHandle={entity.author_handle}
                            authorHandlePrefix="@"
                            platformIcon="xLogo"
                            showAvatarPlatformBadge={false}
                            query={query}
                            shouldResolveImages={shouldResolveImages}
                            bgModules={bgModules}
                        />
                    </div>
                    {
                        <Button
                            variant="default"
                            size="default"
                            onClick={onClaim}
                            loading={isClaiming}
                            className={cn('shrink-0 max-md:w-full', undefined)}
                        >
                            <Icon icon="xLogo" />
                            {'Claim account'}
                        </Button>
                    }
                </div>
            </CardPanel>
        </Card>
    )
}
