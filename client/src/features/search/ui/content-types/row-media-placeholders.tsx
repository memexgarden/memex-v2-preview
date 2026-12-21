import { ExtUIContextType } from '@/ui-scripts/types'
import {
    ContentType,
    TweetContentEntity,
} from '@app/common/features/page-interactions/types'
import { cn } from '@/features/core/ui/coss/lib/utils'
import Icon from '@/features/icons/icon'
import { FileTextIcon } from '@/features/icons'
import { normalizeSocialAccountHandle } from '@app/common/features/social/utils/profile-assets'
import { getPublicAssetUrl } from '@/utils/image-url'
import { useUIContext } from '@/ui-scripts/context-provider'
import type { ContentTypeRenderParams } from './render-spec'
import { CachedImage } from './image'

const getTwitterAvatarUrl = (
    authorHandle: string,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string =>
    getPublicAssetUrl(
        {
            path: `images/avatars/twitter/${normalizeSocialAccountHandle(authorHandle) ?? authorHandle.trim()}`,
        },
        runtimeConfig,
    )

export const RowMediaPlaceholder = ({
    entityType,
}: {
    entityType: ContentType
}) => (
    <div
        data-testid="row-media-placeholder"
        className={cn(
            'w-full h-full min-w-0 min-h-0 flex items-center justify-center',
        )}
    >
        {entityType === 'pdf' ? (
            <FileTextIcon size="32px" className="shrink-0" />
        ) : (
            <Icon icon="memexLogoSolid" size="32px" />
        )}
    </div>
)

export const TweetAuthorMediaPlaceholder = ({
    entity,
    bgModules,
}: {
    entity: TweetContentEntity
    bgModules?: ExtUIContextType['bgModules']
}) => {
    const { services } = useUIContext()
    const authorHandle = entity.author_handle?.trim()
    const authorName = entity.author_name?.trim() || authorHandle || 'Author'
    const authorImageUrl = authorHandle
        ? `https://unavatar.io/twitter/${authorHandle}`
        : undefined
    const authorImageFallbackUrl = authorHandle
        ? getTwitterAvatarUrl(authorHandle, services.runtimeConfig)
        : undefined
    return (
        <div
            data-testid="tweet-author-media-placeholder"
            className={cn(
                'f3-ThumbnailContainer overflow-hidden relative',
                'bg-background',
                undefined,
                cn(
                    'w-full aspect-video block bg-card',
                    cn(
                        'flex items-center justify-center bg-muted',
                        cn('bg-muted', undefined),
                    ),
                ),
            )}
        >
            {
                <CachedImage
                    src={authorImageUrl}
                    fallbackSrc={authorImageFallbackUrl}
                    alt={`${authorName} profile picture`}
                    component="img"
                    bgModules={bgModules}
                    className="w-10.5 h-10.5 object-cover"
                />
            }
        </div>
    )
}
