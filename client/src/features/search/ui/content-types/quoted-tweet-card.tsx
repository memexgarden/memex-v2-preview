import { SearchLogicDependencies } from '../search-container/logic'
import { ExtUIContextType } from '@/ui-scripts/types'
import { type MemexContentEntityResolver } from '@/ui-scripts/content-entity-resolver'
import { type ReactNode } from 'react'
import { type SearchResultDateFormatConfig } from '@app/common/features/users/types'
import type { RuntimeConfig } from '@app/common/services/runtime-config'
import {
    ContentEntity,
    TagEntity,
    TweetContentEntity,
} from '@app/common/features/page-interactions/types'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { useContext } from 'react'
import { SearchResultEntity } from '../search-container/logic'
import {
    QUOTED_TWEET_COLLAPSED_CARD_HEIGHT_PX,
    SOCIAL_MEDIA_PREVIEW_ASPECT_RATIO_HEIGHT,
    SOCIAL_MEDIA_PREVIEW_ASPECT_RATIO_WIDTH,
} from '../result-cards/constants'
import { QuotedTweetExpansionContext } from '../result-cards/utils/top-level-helpers'
import type { ContentTypeRenderParams } from './render-spec'
import { SocialContent } from './social-content'
import {
    getQuotedTweetCollapsedHeight,
    QuotedTweetCardLogic,
} from './quoted-tweet-card-logic'
const STABLE_NOOP = () => {}
export type ResultCardDataProps = {
    services?: ExtUIContextType['services']
    bgModules?: ExtUIContextType['bgModules']
    events?: ExtUIContextType['events']
    globalLogic?: ExtUIContextType['globalLogic']
    contentEntitiesById?: Record<string, ContentEntity>
    referencesByContentEntityId?: ExtUIContextType['globalState']['referencesByContentEntityId']
    tagEntitiesById?: Record<string, TagEntity>
    currentUserId?: string
    deviceInfo?: ExtUIContextType['globalState']['deviceInfo']
    searchResultDateFormat?: SearchResultDateFormatConfig
    hasShadowRoot?: boolean
    shadowRoot?: ShadowRoot
    addContentEntitiesToCache?: (entities: ContentEntity[]) => void
    openVideoMiniPlayer?: ExtUIContextType['globalLogic']['openVideoMiniPlayer']
    emitEvent?: ExtUIContextType['events']['emitDetached']
    onRequestModeChange?: SearchLogicDependencies['onRequestModeChange']
    contentEntityResolver?: MemexContentEntityResolver
    maxExpandedHeight?: string
}
export const QuotedTweetCard = ({
    entity,
    query,
    shouldResolveImages,
    media,
    runtimeConfig,
    outerCardWidthPx,
    NestedResultCard,
    ...cardDataProps
}: {
    entity: TweetContentEntity
    query: string
    shouldResolveImages?: boolean
    media: React.ReactNode
    runtimeConfig: RuntimeConfig
    /** The width of the card that holds the quote, when it is known before render. */
    outerCardWidthPx?: number
    NestedResultCard: ContentTypeRenderParams['NestedResultCard']
} & ResultCardDataProps) => {
    const expansionLogic = useContext(QuotedTweetExpansionContext)
    const { shouldExpandQuotedTweet } = useLogicState(expansionLogic)
    const knownCollapsedHeight = getQuotedTweetCollapsedHeight({
        cardWidthPx: outerCardWidthPx,
        aspectRatioWidth: SOCIAL_MEDIA_PREVIEW_ASPECT_RATIO_WIDTH,
        aspectRatioHeight: SOCIAL_MEDIA_PREVIEW_ASPECT_RATIO_HEIGHT,
    })
    const { logic, state } = useLogic({
        LogicClass: QuotedTweetCardLogic,
        deps: {
            window,
            initialHeight: QUOTED_TWEET_COLLAPSED_CARD_HEIGHT_PX,
            aspectRatioWidth: SOCIAL_MEDIA_PREVIEW_ASPECT_RATIO_WIDTH,
            aspectRatioHeight: SOCIAL_MEDIA_PREVIEW_ASPECT_RATIO_HEIGHT,
        },
        initialInputs: {
            hasKnownCollapsedHeight: knownCollapsedHeight != null,
        },
    })
    const { quoteContainerRef } = logic
    return (
        <div ref={quoteContainerRef} data-testid="twitter-quoted-tweet-card">
            <NestedResultCard
                key={shouldExpandQuotedTweet ? 'expanded' : 'collapsed'}
                {...cardDataProps}
                entity={entity as SearchResultEntity}
                onClick={STABLE_NOOP}
                disableActions
                hideMetadataFooter
                alignContentToStart
                useOverlayCollapseControl
                disableClickToExpand
                disableExpandControls
                forceExpanded={shouldExpandQuotedTweet}
                fixedCollapsedHeight={
                    knownCollapsedHeight ?? state.collapsedHeight
                }
                reserveFixedCollapsedHeight
                // A quote with media is taller than its collapsed height: the
                // media alone is the aspect ratio of almost the same width,
                // and the author header comes on top. A text-only quote
                // measures its DOM.
                precalculatedShrinkable={
                    knownCollapsedHeight != null && media != null
                        ? true
                        : undefined
                }
                shrinkMeasurementKey={[
                    entity.id,
                    'quoted-twitter',
                    entity.updated_at ?? '',
                    query.trim(),
                ].join('|')}
                media={media}
            >
                {({ isCompact }) => (
                    <SocialContent
                        entity={entity}
                        query={query}
                        platformIcon="xLogo"
                        shouldResolveImages={shouldResolveImages}
                        allowQuotedTweet={false}
                        isCompact={isCompact}
                        bgModules={cardDataProps.bgModules}
                        searchResultDateFormat={
                            cardDataProps.searchResultDateFormat
                        }
                        runtimeConfig={runtimeConfig}
                    />
                )}
            </NestedResultCard>
        </div>
    )
}
