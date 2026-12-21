import {
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'
import type {
    SearchResultEntity,
    SearchSnippet,
} from '../search-container/logic'
import type { CSSProperties, ReactNode, Ref } from 'react'
import { ResultCardMediaSlot } from '../result-cards/media-slot'
import { Button } from '@/features/core/ui/coss/button'
import { Badge } from '@/features/core/ui/coss/badge'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type {
    InstagramContentEntity,
    InstagramProfileContentEntity,
} from '@app/common/features/page-interactions/types'
import { normalizeInstagramMediaEntries } from '@/features/instagram/utils/media'
import { PlainTextContent } from '../result-cards/utils/plain-text-content'
import {
    buildSocialMediaPreviewItems,
    getInstagramAvatarUrl,
    getInstagramMediaUrl,
    renderMatchSnippetDescriptions,
} from '../result-cards/utils/top-level-helpers'
import { formatDateTime } from '../result-cards/utils/format-search-result-date'
import { applyAdaptiveTextBodyShrink } from './render-spec'
import { ProfileCardContent } from './profile-card'
import { SocialAuthorHeader } from './social-author-header'
import { InstagramMediaCarousel } from './instagram-media-carousel'
import {
    describeInstagramPostTextBodyForView,
    describeProfileTextBodyForView,
} from './list-text-body-layouts'
const getInstagramPostText = (entity: InstagramContentEntity): string =>
    entity.caption?.trim() ?? ''
const formatCompactCount = (value: number | undefined): string | undefined => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return undefined
    }
    return new Intl.NumberFormat(undefined, {
        notation: 'compact',
        maximumFractionDigits: 1,
    }).format(value)
}
const InstagramPostContent = ({
    entity,
    query,
    snippets,
    chunkMatches,
    isCompact = false,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
    authorHeader,
    isListRow = false,
}: {
    entity: InstagramContentEntity
    query: string
    snippets: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    isCompact?: boolean
    textBodyRef?: Ref<HTMLDivElement>
    isTextBodyClamped?: boolean
    collapsedTextLines?: number
    authorHeader: ReactNode
    isListRow?: boolean
}) => {
    const matchDescriptions = renderMatchSnippetDescriptions({
        snippets,
        query,
        chunkMatches,
        shouldShrink: isCompact,
    })
    const caption = getInstagramPostText(entity)
    return (
        <div
            className={cn(
                !isListRow
                    ? 'flex flex-col min-w-0'
                    : "flex flex-col min-w-0 justify-center flex-1 [&_[data-social-author-header='true']]:pt-0 [&_[data-social-author-header='true']]:pb-0",
            )}
        >
            {authorHeader}
            <div className="result-card-text-section">
                {matchDescriptions ? (
                    <div
                        className={cn(
                            'min-w-0',
                            isTextBodyClamped === true &&
                                collapsedTextLines != null &&
                                cn(
                                    'line-clamp-(--shrinkable-text-body-10)',
                                    'max-h-(--shrinkable-text-max-height)',
                                    'text-ellipsis',
                                ),
                        )}
                        style={
                            {
                                '--shrinkable-text-body-10': collapsedTextLines,
                                '--shrinkable-text-max-height':
                                    collapsedTextLines != null
                                        ? `calc(${collapsedTextLines} * 1.7em + 0.35em)`
                                        : undefined,
                            } as CSSProperties
                        }
                        ref={textBodyRef}
                        data-testid="shrinkable-text-body"
                        data-is-clamped={
                            isTextBodyClamped === true ? 'true' : undefined
                        }
                        data-line-clamp={collapsedTextLines?.toString()}
                    >
                        {matchDescriptions}
                    </div>
                ) : caption ? (
                    <div
                        className={cn(
                            'text-base text-muted-foreground block overflow-visible',
                            cn('wrap-anywhere', 'break-words'),
                            cn(
                                !isListRow
                                    ? ''
                                    : 'block overflow-visible whitespace-normal line-clamp-none',
                                cn(
                                    isCompact === false &&
                                        'block overflow-visible',
                                    collapsedTextLines != null &&
                                        'text-ellipsis',
                                ) as string | undefined,
                            ),
                        )}
                        data-result-card-description="true"
                    >
                        {
                            <PlainTextContent
                                ref={textBodyRef}
                                text={caption}
                                query={query}
                                clampLines={
                                    isTextBodyClamped
                                        ? collapsedTextLines
                                        : undefined
                                }
                                containerProps={{
                                    className: cn(
                                        isListRow && 'whitespace-normal',
                                    ),
                                }}
                            />
                        }
                    </div>
                ) : null}
            </div>
        </div>
    )
}
export const renderInstagramResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const entity = params.entity as InstagramContentEntity
    const authorHandle = entity.author_handle?.trim()
    const authorName =
        entity.author_name?.trim() || authorHandle || 'Instagram user'
    const caption = getInstagramPostText(entity)
    const previewItems = buildSocialMediaPreviewItems({
        mediaEntries: normalizeInstagramMediaEntries(entity),
        getAssetUrl: (assetId) =>
            getInstagramMediaUrl(assetId, params.runtimeConfig),
        preferStoredAssets: true,
    })
    const storedAvatarUrl = authorHandle
        ? getInstagramAvatarUrl(authorHandle, params.runtimeConfig)
        : undefined
    const renderAuthorHeader = (listMetadataTags?: ReactNode) => (
        <SocialAuthorHeader
            authorName={authorName}
            authorHandle={authorHandle}
            authorHandlePrefix="@"
            authorImageUrl={
                storedAvatarUrl ?? entity.author_profile_picture_url
            }
            authorImageFallbackUrl={
                storedAvatarUrl ? entity.author_profile_picture_url : undefined
            }
            isAuthorImageLoading={
                params.shouldShowPendingAuthorImageLoading ||
                (params.isStreamingImport === true &&
                    !storedAvatarUrl &&
                    !entity.author_profile_picture_url)
            }
            platformIcon="instagramLogo"
            query={params.query}
            shouldResolveImages
            viewMode={params.viewMode}
            listMetadataTags={listMetadataTags}
            bgModules={params.bgModules}
        />
    )
    const carousel =
        previewItems.length > 0 ? (
            <InstagramMediaCarousel
                bgModules={params.bgModules}
                items={previewItems}
            />
        ) : null
    const showPreviewCaption =
        params.entity.unsaved &&
        'isFake' in entity &&
        entity.isFake === true &&
        !!caption
    const shouldRenderText =
        params.viewMode === 'list' || !carousel || showPreviewCaption
    const spec: ContentTypeRenderSpec = {
        actionsPosition: 'top-right',
        tooltip:
            params.initialTooltip ||
            `Saved ${formatDateTime(entity.created_at)}`,
        forceOverlayMetadataFooter: params.viewMode !== 'list' && !!carousel,
        useOverlayCollapseControl: params.viewMode !== 'list' && !!carousel,
    }
    if (carousel) {
        spec.media = carousel
    }
    if (params.viewMode === 'list' && carousel) {
        spec.media = null
        spec.wrapListContentColumn = false
        spec.suppressRowMediaPlaceholder = true
        spec.usesNestedRowMediaSlots = true
    }
    spec.pretextTextBody = describeInstagramPostTextBodyForView({
        viewMode: params.viewMode,
        hasCarousel: carousel != null && !showPreviewCaption,
        text: caption,
        snippets: params.snippets,
        chunkMatches: params.previewChunkMatches,
    })
    if (shouldRenderText) {
        spec.children = ({
            isCompact,
            textBodyRef,
            isTextBodyClamped,
            collapsedTextLines,
            listMetadataTags,
        }) => {
            const content = (
                <InstagramPostContent
                    entity={entity}
                    query={params.query}
                    snippets={params.snippets}
                    chunkMatches={params.previewChunkMatches}
                    isCompact={isCompact}
                    authorHeader={renderAuthorHeader(listMetadataTags)}
                    isListRow={params.viewMode === 'list' && !!carousel}
                    textBodyRef={textBodyRef}
                    isTextBodyClamped={isTextBodyClamped}
                    collapsedTextLines={collapsedTextLines}
                />
            )
            if (params.viewMode !== 'list' || !carousel) {
                return content
            }
            return (
                <div
                    data-testid="instagram-list-post-rows"
                    className={cn('w-full min-w-0 flex flex-col gap-1')}
                >
                    <div
                        data-testid="instagram-list-post-row"
                        className={cn(
                            'w-full min-w-0 min-h-21 flex items-stretch',
                            'gap-3',
                            'box-border',
                        )}
                    >
                        <div
                            data-testid="instagram-list-post-media"
                            className={cn('contents')}
                        >
                            {
                                <ResultCardMediaSlot
                                    viewMode="list"
                                    className="m-1"
                                >
                                    {carousel}
                                </ResultCardMediaSlot>
                            }
                        </div>
                        {
                            <div
                                data-testid="instagram-list-post-text"
                                className={cn(
                                    "w-full min-w-0 flex flex-col [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:m-4",
                                    cn(
                                        "flex-auto self-stretch justify-center [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:justify-start",
                                        'justify-center pt-1 pb-1',
                                    ),
                                )}
                            >
                                {content}
                            </div>
                        }
                    </div>
                </div>
            )
        }
        applyAdaptiveTextBodyShrink(spec, params)
    } else {
        spec.children = () => renderAuthorHeader()
    }
    return spec
}
const InstagramProfileFooter = ({
    entity,
    viewMode,
}: {
    entity: InstagramProfileContentEntity
    viewMode?: ContentTypeRenderParams['viewMode']
}) => {
    const shouldRenderBioLinks = viewMode !== 'list'
    if (
        !entity.is_verified &&
        (!shouldRenderBioLinks ||
            !entity.bio_links ||
            entity.bio_links.length === 0)
    ) {
        return null
    }
    return (
        <div
            className={cn(
                viewMode !== 'list'
                    ? 'flex flex-wrap gap-1 items-center min-w-0 h-6 overflow-hidden'
                    : 'flex flex-wrap gap-1 items-center min-w-0',
            )}
        >
            {entity.is_verified ? <Badge>Verified</Badge> : null}
            {shouldRenderBioLinks ? (
                <InstagramProfileBioLinks entity={entity} />
            ) : null}
        </div>
    )
}
export const renderInstagramProfileResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const entity = params.entity as InstagramProfileContentEntity
    const avatar = entity.media?.find((media) => media.type === 'avatar')
    const authorName =
        entity.author_name?.trim() ||
        entity.author_handle?.trim() ||
        'Instagram user'
    const spec: ContentTypeRenderSpec = {
        actionsPosition: 'top-right',
        tooltip:
            params.initialTooltip ||
            `Saved ${formatDateTime(entity.created_at)}`,
    }
    spec.pretextTextBody = describeProfileTextBodyForView({
        viewMode: params.viewMode,
        text: entity.description,
        snippets: params.snippets,
        chunkMatches: params.previewChunkMatches,
    })
    applyAdaptiveTextBodyShrink(spec, params)
    spec.children = ({
        isCompact,
        textBodyRef,
        isTextBodyClamped,
        collapsedTextLines,
        listMetadataTags,
    }) => {
        const hasProfileStats =
            typeof entity.follower_count === 'number' ||
            typeof entity.following_count === 'number'
        const profileStats = hasProfileStats ? (
            <InstagramProfileHeaderStats entity={entity} />
        ) : null
        const headerBioLinks =
            params.viewMode === 'list' ? (
                <InstagramProfileBioLinks entity={entity} />
            ) : null
        const headerMetadata =
            profileStats || headerBioLinks || listMetadataTags ? (
                <div className="inline-flex items-center gap-2 min-w-0 whitespace-nowrap">
                    {profileStats}
                    {headerBioLinks}
                    {listMetadataTags}
                </div>
            ) : null
        return (
            <ProfileCardContent
                isAuthorImageLoading={
                    params.shouldShowPendingAuthorImageLoading
                }
                hideBanner
                avatarUrl={
                    entity.author_handle
                        ? getInstagramAvatarUrl(
                              entity.author_handle,
                              params.runtimeConfig,
                          )
                        : avatar?.original_url
                }
                avatarFallbackUrl={
                    entity.author_handle ? avatar?.original_url : undefined
                }
                authorName={authorName}
                authorHandle={entity.author_handle}
                authorHandlePrefix="@"
                platformIcon="instagramLogo"
                description={entity.description}
                query={params.query}
                snippets={params.snippets}
                chunkMatches={params.previewChunkMatches}
                shouldResolveImages
                footerAction={
                    <InstagramProfileFooter
                        entity={entity}
                        viewMode={params.viewMode}
                    />
                }
                viewMode={params.viewMode}
                isCompact={isCompact}
                bgModules={params.bgModules}
                listMetadataTags={headerMetadata}
                textBodyRef={textBodyRef}
                isTextBodyClamped={isTextBodyClamped}
                collapsedTextLines={collapsedTextLines}
            />
        )
    }
    return spec
}
const InstagramProfileHeaderStats = ({
    entity,
}: {
    entity: InstagramProfileContentEntity
}) => {
    const followers = formatCompactCount(entity.follower_count)
    const following = formatCompactCount(entity.following_count)
    if (!followers && !following) {
        return null
    }
    return (
        <span className="inline-flex items-center shrink-0 gap-1.5 min-w-0 whitespace-nowrap">
            {followers ? (
                <div className="text-muted-foreground min-w-0 box-content inline text-xs whitespace-nowrap">
                    {followers} followers
                </div>
            ) : null}
            {following ? (
                <div className="text-muted-foreground min-w-0 box-content inline text-xs whitespace-nowrap">
                    {following} following
                </div>
            ) : null}
        </span>
    )
}
const InstagramProfileBioLinks = ({
    entity,
}: {
    entity: InstagramProfileContentEntity
}) => {
    if (!entity.bio_links || entity.bio_links.length === 0) {
        return null
    }
    return (
        <>
            {entity.bio_links.slice(0, 2).map((link) => (
                <Button
                    variant="link"
                    key={link}
                    render={
                        <a
                            href={link}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={link.replace(/^https?:\/\//i, '')}
                        />
                    }
                    data-result-card-interactive="true"
                    onClick={(event) => event.stopPropagation()}
                    className="max-w-full overflow-visible shrink-0 whitespace-nowrap"
                >
                    {link.replace(/^https?:\/\//i, '')}
                </Button>
            ))}
        </>
    )
}
