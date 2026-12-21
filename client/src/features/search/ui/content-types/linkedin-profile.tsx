import type { ReactNode, Ref } from 'react'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { LinkedInProfileContentEntity } from '@app/common/features/page-interactions/types'
import { normalizeSocialAccountHandle } from '@app/common/features/social/utils/profile-assets'
import { getPublicAssetUrl } from '@/utils/image-url'
import type { ResultCardViewMode } from '../result-cards/logic'
import type {
    SearchResultEntity,
    SearchSnippet,
} from '../search-container/logic'
import { formatDateTime } from '../result-cards/utils/format-search-result-date'
import { describeProfileTextBodyForView } from './list-text-body-layouts'
import { ProfileCardContent } from './profile-card'
import {
    applyAdaptiveTextBodyShrink,
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'

type ShrinkableTextBodyRenderProps = {
    textBodyRef?: Ref<HTMLDivElement>
    isTextBodyClamped?: boolean
    isPreviewCollapsed?: boolean
    collapsedTextLines?: number
}

const getLinkedInStoredAuthorAvatarUrl = (
    authorHandle: string | undefined,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string | undefined => {
    const normalizedHandle = normalizeSocialAccountHandle(authorHandle)
    return normalizedHandle
        ? getPublicAssetUrl(
              {
                  path: `images/avatars/linkedin/${normalizedHandle}`,
              },
              runtimeConfig,
          )
        : undefined
}

const getLinkedInProfileAvatarUrl = (
    entity: LinkedInProfileContentEntity,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string =>
    getPublicAssetUrl(
        {
            path: `images/avatars/linkedin-profile/${entity.id}`,
        },
        runtimeConfig,
    )

export const LinkedInProfileContent = ({
    entity,
    query = '',
    snippets = [],
    chunkMatches,
    shouldResolveImages,
    viewMode,
    isCompact = false,
    bgModules,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
    listMetadataTags,
    runtimeConfig,
}: {
    entity: LinkedInProfileContentEntity
    query?: string
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    shouldResolveImages?: boolean
    viewMode?: ResultCardViewMode
    isCompact?: boolean
    bgModules?: ExtUIContextType['bgModules']
    listMetadataTags?: ReactNode
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
} & ShrinkableTextBodyRenderProps) => {
    const avatarEntry = entity.media?.find((media) => media.type === 'avatar')
    const bannerEntry = entity.media?.find((media) => media.type === 'banner')
    const storedAuthorAvatarUrl = getLinkedInStoredAuthorAvatarUrl(
        entity.author_handle,
        runtimeConfig,
    )
    return (
        <ProfileCardContent
            bannerUrl={
                bannerEntry
                    ? getPublicAssetUrl(
                          {
                              path: `images/banners/linkedin-profile/${entity.id}`,
                          },
                          runtimeConfig,
                      )
                    : undefined
            }
            bannerFallbackUrl={bannerEntry?.original_url}
            hideBanner={viewMode === 'list'}
            avatarUrl={getLinkedInProfileAvatarUrl(entity, runtimeConfig)}
            avatarFallbackUrl={storedAuthorAvatarUrl}
            avatarFallbackUrls={[
                avatarEntry?.original_url,
                entity.author_avatar_url,
            ].filter((url): url is string => Boolean(url))}
            authorName={
                entity.author_name || entity.title || entity.author_handle || ''
            }
            authorHandle={entity.author_handle}
            platformIcon="linkedin"
            description={entity.description}
            query={query}
            snippets={snippets}
            chunkMatches={chunkMatches}
            shouldResolveImages={shouldResolveImages}
            viewMode={viewMode}
            isCompact={isCompact}
            bgModules={bgModules}
            listMetadataTags={listMetadataTags}
            textBodyRef={textBodyRef}
            isTextBodyClamped={isTextBodyClamped}
            collapsedTextLines={collapsedTextLines}
        />
    )
}

export const renderLinkedInProfileResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const spec: ContentTypeRenderSpec = {
        actionsPosition: 'top-right',
        tooltip:
            params.initialTooltip ||
            `Saved ${formatDateTime(params.entity.created_at)}`,
    }
    applyAdaptiveTextBodyShrink(spec, params)
    spec.pretextTextBody = describeProfileTextBodyForView({
        viewMode: params.viewMode,
        text: (params.entity as LinkedInProfileContentEntity).description,
        snippets: params.snippets,
        chunkMatches: params.previewChunkMatches,
    })
    spec.children = ({
        isCompact,
        textBodyRef,
        isTextBodyClamped,
        collapsedTextLines,
        listMetadataTags,
    }) => (
        <LinkedInProfileContent
            entity={params.entity as LinkedInProfileContentEntity}
            query={params.query}
            snippets={params.snippets}
            chunkMatches={params.previewChunkMatches}
            viewMode={params.viewMode}
            isCompact={isCompact}
            textBodyRef={textBodyRef}
            isTextBodyClamped={isTextBodyClamped}
            collapsedTextLines={collapsedTextLines}
            listMetadataTags={listMetadataTags}
            bgModules={params.bgModules}
            runtimeConfig={params.runtimeConfig}
        />
    )
    return spec
}
