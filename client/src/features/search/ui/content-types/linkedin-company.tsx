import type { LinkedInCompanyContentEntity } from '@app/common/features/page-interactions/types'
import { getPublicAssetUrl } from '@/utils/image-url'

import { ProfileCardContent } from './profile-card'
import { describeProfileTextBodyForView } from './list-text-body-layouts'
import {
    applyAdaptiveTextBodyShrink,
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'
import { formatDateTime } from '../result-cards/utils/format-search-result-date'

const formatEmployeeCount = (
    employeeCount: number | undefined,
): string | null =>
    typeof employeeCount === 'number' && Number.isFinite(employeeCount)
        ? new Intl.NumberFormat().format(employeeCount)
        : null

const buildCompanyDescription = (
    entity: LinkedInCompanyContentEntity,
): string | undefined => {
    const summary = [entity.slogan, entity.description].filter(
        (value, index, values): value is string =>
            typeof value === 'string' &&
            value.trim().length > 0 &&
            values.indexOf(value) === index,
    )
    const facts = [
        ['Employees', formatEmployeeCount(entity.employee_count)],
        ['Website', entity.website],
        ['Industry', entity.industry],
        ['Company size', entity.company_size],
        ['Headquarters', entity.headquarters],
        ['Type', entity.company_type],
        [
            'Founded',
            typeof entity.founded === 'number' ? String(entity.founded) : null,
        ],
    ]
        .filter((entry): entry is [string, string] => {
            const value = entry[1]
            return typeof value === 'string' && value.trim().length > 0
        })
        .map(([label, value]) => `${label}: ${value}`)

    const sections = [...summary, facts.join(' · ')].filter(Boolean)
    return sections.length > 0 ? sections.join('\n\n') : undefined
}

const getCompanyHandle = (
    entity: LinkedInCompanyContentEntity,
): string | undefined => {
    for (const candidate of [
        entity.canonical_url,
        entity.url,
        entity.external_id,
    ]) {
        if (!candidate) continue
        try {
            const match = new URL(candidate).pathname.match(
                /^\/company\/([^/?#]+)/,
            )
            if (match?.[1]) return match[1]
        } catch {
            continue
        }
    }
    return undefined
}

export const LinkedInCompanyContent = ({
    entity,
    query = '',
    snippets = [],
    chunkMatches,
    viewMode,
    isCompact = false,
    bgModules,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
    listMetadataTags,
    runtimeConfig,
}: {
    entity: LinkedInCompanyContentEntity
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
    query?: string
    snippets?: ContentTypeRenderParams['snippets']
    chunkMatches?: ContentTypeRenderParams['previewChunkMatches']
    viewMode?: ContentTypeRenderParams['viewMode']
    isCompact?: boolean
    bgModules?: ContentTypeRenderParams['bgModules']
    textBodyRef?: React.Ref<HTMLDivElement>
    isTextBodyClamped?: boolean
    collapsedTextLines?: number
    listMetadataTags?: React.ReactNode
}) => {
    const logo = entity.media?.find((entry) => entry.type === 'avatar')
    const banner = entity.media?.find((entry) => entry.type === 'banner')
    const remoteLogoUrl = logo?.original_url ?? entity.logo_url
    const remoteBannerUrl = banner?.original_url ?? entity.banner_url
    const storedLogoUrl = remoteLogoUrl
        ? getPublicAssetUrl(
              { path: `images/avatars/linkedin-company/${entity.id}` },
              runtimeConfig,
          )
        : undefined
    const storedBannerUrl = remoteBannerUrl
        ? getPublicAssetUrl(
              { path: `images/banners/linkedin-company/${entity.id}` },
              runtimeConfig,
          )
        : undefined

    return (
        <div data-testid="linkedin-company-card-content">
            <ProfileCardContent
                bannerUrl={storedBannerUrl}
                bannerFallbackUrl={remoteBannerUrl}
                hideBanner={viewMode === 'list'}
                avatarUrl={storedLogoUrl}
                avatarFallbackUrl={remoteLogoUrl}
                authorName={entity.name || entity.title}
                authorHandle={getCompanyHandle(entity)}
                platformIcon="linkedin"
                description={buildCompanyDescription(entity)}
                query={query}
                snippets={snippets}
                chunkMatches={chunkMatches}
                viewMode={viewMode}
                isCompact={isCompact}
                bgModules={bgModules}
                listMetadataTags={listMetadataTags}
                textBodyRef={textBodyRef}
                isTextBodyClamped={isTextBodyClamped}
                collapsedTextLines={collapsedTextLines}
            />
        </div>
    )
}

export const renderLinkedInCompanyResultCardContent = (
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
        text: buildCompanyDescription(
            params.entity as LinkedInCompanyContentEntity,
        ),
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
        <LinkedInCompanyContent
            entity={params.entity as LinkedInCompanyContentEntity}
            query={params.query}
            snippets={params.snippets}
            chunkMatches={params.previewChunkMatches}
            viewMode={params.viewMode}
            isCompact={isCompact}
            bgModules={params.bgModules}
            textBodyRef={textBodyRef}
            isTextBodyClamped={isTextBodyClamped}
            collapsedTextLines={collapsedTextLines}
            listMetadataTags={listMetadataTags}
            runtimeConfig={params.runtimeConfig}
        />
    )

    return spec
}
