import { ExtUIContextType } from '@/ui-scripts/types'
import { type ReactNode } from 'react'
import { IconSource } from '@/features/icons/types'
import {
    Avatar,
    AvatarImage,
    AvatarFallback,
} from '@/features/core/ui/coss/avatar'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { SourceIcon } from '@/features/icons/source-icon'
import { HighlightedText } from '../result-cards/utils'
import type { ResultCardViewMode } from '../result-cards/logic'
import { CachedImage } from './image'
import { ResultCardTitleSkeleton } from './result-card-skeletons'
const trimNonEmptyString = (value?: string | null): string | undefined => {
    if (typeof value !== 'string') {
        return undefined
    }
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
}
const AUTHOR_AVATAR_RETRY_OPTIONS = {
    maxAttempts: 5,
    intervalMs: 6_250,
}
function shouldRetryStoredAvatarUrl(url?: string): boolean {
    return url?.includes('/images/avatars/') === true
}
export const SocialAuthorHeader = ({
    isAuthorImageLoading = false,
    showAuthorNameSkeleton = false,
    authorImageUrl,
    authorImageFallbackUrl,
    authorImageFallbackUrls,
    authorName,
    authorHandle,
    authorHandlePrefix = '',
    metadataParts: passedMetadataParts,
    platformIcon,
    metadataIconSize = '18px',
    query = '',
    shouldResolveImages,
    viewMode,
    className,
    listMetadataTags,
    bgModules,
}: {
    isAuthorImageLoading?: boolean
    showAuthorNameSkeleton?: boolean
    authorImageUrl?: string
    authorImageFallbackUrl?: string
    authorImageFallbackUrls?: string[]
    authorName: string
    authorHandle?: string
    authorHandlePrefix?: string
    metadataParts?: Array<string | undefined>
    platformIcon: IconSource
    metadataIconSize?: string
    showAvatarPlatformBadge?: boolean
    query?: string
    shouldResolveImages?: boolean
    viewMode?: ResultCardViewMode
    className?: string
    listMetadataTags?: React.ReactNode
    bgModules?: ExtUIContextType['bgModules']
}) => {
    const metadataParts = (
        passedMetadataParts ?? [
            authorHandle ? `${authorHandlePrefix}${authorHandle}` : undefined,
        ]
    ).filter((part): part is string => trimNonEmptyString(part) != null)
    return (
        <div
            data-result-card-mobile-action-target="true"
            data-social-author-header="true"
            className={cn(
                'flex items-center gap-3 w-full min-w-0 shrink-0 mb-2',
                className,
            )}
        >
            <Avatar
                data-author-image-loading={
                    isAuthorImageLoading ? 'true' : 'false'
                }
            >
                {!isAuthorImageLoading &&
                (authorImageUrl ||
                    authorImageFallbackUrl ||
                    authorImageFallbackUrls?.some(Boolean)) ? (
                    <CachedImage
                        src={authorImageUrl}
                        fallbackSrc={authorImageFallbackUrl}
                        fallbackSrcs={authorImageFallbackUrls}
                        component={AvatarImage}
                        shouldResolve={shouldResolveImages}
                        retryUnavailable={
                            shouldRetryStoredAvatarUrl(authorImageUrl)
                                ? AUTHOR_AVATAR_RETRY_OPTIONS
                                : undefined
                        }
                        bgModules={bgModules}
                    />
                ) : null}
                <AvatarFallback>
                    {isAuthorImageLoading ? (
                        <Spinner className="size-4" />
                    ) : (
                        authorName.trim().charAt(0).toUpperCase()
                    )}
                </AvatarFallback>
            </Avatar>
            <div
                data-testid="social-header-text-column"
                className={cn('flex flex-1 flex-col gap-0.5 min-w-0')}
            >
                <div
                    data-testid="social-header-title-row"
                    className={cn(
                        'flex items-center gap-2 min-w-0',
                        viewMode === 'list' && 'mr-24',
                    )}
                >
                    <div
                        data-result-card-mobile-action-target="true"
                        className={cn(
                            'font-medium leading-tight truncate *:truncate flex-1 min-w-0',
                        )}
                    >
                        {showAuthorNameSkeleton ? (
                            <ResultCardTitleSkeleton />
                        ) : (
                            <HighlightedText text={authorName} query={query} />
                        )}
                    </div>
                </div>
                {(metadataParts.length > 0 || listMetadataTags != null) && (
                    <div
                        data-testid="social-header-metadata-line"
                        className={cn(
                            'flex items-center gap-1.5 min-w-0 text-sm text-muted-foreground',
                            undefined,
                        )}
                    >
                        {metadataParts.length > 0 ? (
                            <>
                                <SourceIcon
                                    icon={platformIcon}
                                    size={metadataIconSize}
                                    originalImage
                                />
                                <span
                                    className={cn(
                                        'inline-flex items-center gap-1.5 min-w-0',
                                    )}
                                >
                                    {metadataParts.map((part, index) => (
                                        <span
                                            key={`${part}-${index}`}
                                            className={cn(
                                                'inline-flex items-center gap-1.5 min-w-0',
                                            )}
                                        >
                                            {index > 0 && (
                                                <span
                                                    aria-hidden="true"
                                                    className={cn('flex-none')}
                                                >
                                                    ·
                                                </span>
                                            )}
                                            <span
                                                className={cn(
                                                    'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap',
                                                )}
                                            >
                                                {part}
                                            </span>
                                        </span>
                                    ))}
                                </span>
                            </>
                        ) : null}
                        {listMetadataTags ? (
                            <div
                                data-testid="list-metadata-tags"
                                className={cn(
                                    'flex items-center flex-1 min-w-0 ml-1.5 result-card-header-tags',
                                )}
                            >
                                {listMetadataTags}
                            </div>
                        ) : null}
                    </div>
                )}
            </div>
        </div>
    )
}
