import './result-card-content.css'
import {
    getListRowTextInsetPx,
    getPrecalculatedTextBodyShrink,
    type ResultCardTextBodyLayout,
} from './utils/text-body-layout'
import {
    type PdfIngestionStatus,
    type ResultCardAnnotationHydrationState,
    type SearchResultPreviewMode,
    getAnnotationResultContentReadinessKey,
    shouldShowResultCardUnsortedPill,
    AnnotationAuthorIdentity,
    QuotedTweetExpansionContext,
    RESULT_CARD_MENU_SHORTCUT_ACTION_IDS,
    ReferenceHeaderIcon,
    buildPublicProfileFallbackFromUserRecord,
    estimateTweetTextLineCount,
    getAnnotationEditorReferenceIds,
    getAnnotationHighlightNotePreviewContent,
    getAnnotationReferencedContentMeasurementKey,
    getMatchedMediaIndices,
    getPdfIngestionStatus,
    getResultCardSnippets,
    getTweetDisplayText,
    hasImageBackedChunkMatch,
    hasTwitterQuoteReference,
    isPdfIndexingStatusInProgress,
    mergeReferenceIds,
} from './utils/top-level-helpers'
import { type CachedImageSourceMode } from '../content-types/image'
import type {
    ResultCardActions,
    ResultCardLogicDependencies,
    ResultCardViewMode,
} from './logic-state'
import {
    type BookTitleSectionVisibility,
    ANNOTATION_REFERENCE_PREVIEW_HEIGHT_PX,
    ANNOTATION_RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX,
    SHRUNK_TEXT_LINES_WITH_MEDIA,
    SHRUNK_TEXT_LINES_WITHOUT_MEDIA,
} from './constants'
import {
    SearchSnippet,
    SearchLogicDependencies,
    SearchResultEntity,
} from '../search-container/logic'
import type { MemexContentEntityResolver } from '@/ui-scripts/content-entity-resolver'
import type { MemexEditorRef } from '@/features/editor/types'
import type {
    EditorConfirmEditOptions,
    DashboardViewType,
} from '@/features/dashboard/types'
import { type ResultTemplateSettings } from '@app/common/features/result-templates/types'
import {
    type KeyboardShortcut,
    type SearchResultDateFormatConfig,
    type ShortcutActionId,
    SETTINGS_CONFIG,
} from '@app/common/features/users/types'

import {
    SelectorEntity,
    TagEntity,
    AnnotationEntity,
    ContentEntity,
    getContentEntityReferenceIds,
    LinkedInContentEntity,
    TweetContentEntity,
    YoutubeContentEntity,
} from '@app/common/features/page-interactions/types'
import { IconSource } from '@/features/icons/types'
import { ResultCardTagPillSkeleton } from '../content-types/result-card-skeletons'
import {
    emptyResultTagStore,
    ResultCardObserver,
    ResultCardTagPills,
    type ResultCardObservedState,
} from './result-card-observer-and-tags'
import { type ListMenuItem } from './action-menu-overlays'
import {
    LazyResultCardActionMenu,
    LazyResultCardMobileActionSheet,
    LazyResultCardTagPicker,
    LazyResultCardTagPickerOverlay,
    LazyResultCardTemplateEditor,
} from './lazy-overlays'
import {
    isResultCardSelectionViewActive,
    ResultCardDefaultActionCluster,
    ResultCardListSelectionShortcut,
    ResultCardSelectionShortcut,
    type ResultCardSelectionModeSource,
} from './selection-mode'
import { ResultCardFrame } from '@/features/ui-components/ui/result-card-frame'
import { HeightStabilizedContent } from './height-stabilized-content'
import {
    createElement,
    useEffect,
    useLayoutEffect,
    type CSSProperties,
    type DragEvent,
    type MouseEvent,
    type PointerEvent,
    type ReactNode,
    type Ref,
} from 'react'
import { flushSync } from 'react-dom'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Badge } from '@/features/core/ui/coss/badge'
import { OverlayButton } from '@/features/core/ui/project-registry/overlay-button/overlay-button'
import { buildResultCardStatusPills } from './result-card-status-pills'
import { Button } from '@/features/core/ui/coss/button'
import { MenuTrigger } from '@/features/core/ui/components/responsive-menu'
import { NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID } from '@app/common/features/feature-flags'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { getContentEntityUrl } from '@/utils/page-interactions'
import { TagPillGroup } from '@/features/core/ui/components/tag-picker-pill-list'
import { shouldIncludeBottomSystemSafeArea } from '@/features/ui-environment/device-info'
import { useLogic } from '@/features/core/logic/use-logic'
import { useFrontendApp } from '@/features/core/ui/frontend-app-context'
import { useLogicState } from '@/features/core/logic/use-logic-state'

import {
    getResultTemplateSetting,
    isResultTemplateContentType,
} from '@app/common/features/result-templates'
import { getPublicImageUrl } from '@/utils/image-url'
import {
    getAnnotationReferenceHeaderText,
    resolveAnnotationReferenceEntityFromCache,
} from '@/utils/annotation-export'
import { getViewerUrlForContentEntity } from '@/utils/open-in-viewer'
import {
    useUICapabilities,
    useMemexEditorContext,
    useObsidianCapabilities,
} from '@/ui-scripts/ui-capabilities'
import { getCanonicalContentEntityId } from '@/ui-scripts/content-entity-cache'
import { useFeatureFlag } from '@/features/feature-flags/ui'
import { useUIContext } from '@/ui-scripts/context-provider'
import { ExtUIContextType } from '@/ui-scripts/types'
import { getNativeTitle } from '@/utils/native-title'
import { getEntityShareTitle, resolveEntityFromCache } from './logic'
import { ResultCardShellLogic } from './result-card-shell-logic'
import { ResultCardHotkeyLogic } from './result-card-hotkey-logic'
import { UniversalResultCardViewLogic } from './universal-result-card-view-logic'
import { getEntityShareUrl } from './result-card-references'
import {
    formatDateTime,
    formatSearchResultDate,
    resolveSearchResultDateValue,
} from './utils/format-search-result-date'
import {
    getCurrentLocationSearch,
    getMobilePlatformFromCurrentWindow,
    getNativeOpenTarget,
    getAiChatUrlForResultCardThread,
    getPrimaryMobileMemexOpenUrl,
    getViewerUrlForResultCardContentId,
    shouldForceMobileActionSheetForCurrentWindow,
} from './utils/mobile-open'
import { getYoutubeVideoId } from './youtube-utils'
import { RowMediaPlaceholder } from '../content-types/annotation'
import { renderResultCardContentForType } from '../content-types/render-result-card-content'
export type { CachedImageSourceMode } from '../content-types/image'
export { TwitterProfileClaimCard } from '../content-types/twitter-profile-claim-card'
export { ResultCardFrame } from '@/features/ui-components/ui/result-card-frame'
export { LoadingRowSkeleton } from './loading-row-skeleton'
export {
    getAnnotationResultContentReadinessKey,
    shouldShowResultCardUnsortedPill,
} from './utils/top-level-helpers'
export type {
    ResultCardAnnotationHydrationState,
    SearchResultPreviewMode,
} from './utils/top-level-helpers'
export type { BookTitleSectionVisibility } from './constants'
export type { ResultCardLogic } from './logic'
export type { ResultCardActions, ResultCardViewMode } from './logic-state'
import { useScopedResultEditorRuntime } from './utils/scoped-result-editor-runtime'
import { schedulePostPaintShrinkMeasurement } from './utils/shrink-measurement'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    ResultCardFooterControls,
    ResultCardNotesActionIcon,
    ResultCardNotesButton,
} from './note-presence'
import {
    AudioLinesIcon,
    BotIcon,
    CalendarIcon,
    CheckIcon,
    ChevronDownIcon,
    ChevronUpIcon,
    CopyIcon,
    EllipsisIcon,
    ExternalLinkIcon,
    GlobeIcon,
    HashIcon,
    HeartIcon,
    HighlighterIcon,
    LockKeyholeIcon,
    PlusIcon,
    Share2Icon,
    SquarePenIcon,
    Trash2Icon,
    UsersIcon,
} from '@/features/icons'

type MobileMemexOpenTarget = {
    url: string
    savedUrl?: string | null
    selectorId?: string
}
const getAnnotationMobileMemexOpenTarget = (params: {
    annotation: AnnotationEntity
    referenceIds: string[]
    contentEntitiesById: Record<string, ContentEntity>
    userId?: string
    runtimeConfig: ExtUIContextType['services']['runtimeConfig']
    getRelatedContentIds?: (id: string) => string[] | undefined
}): MobileMemexOpenTarget | null => {
    const selectorEntity = params.referenceIds
        .map((referenceId) =>
            resolveEntityFromCache(params.contentEntitiesById, referenceId),
        )
        .find((entity): entity is SelectorEntity => entity?.type === 'selector')
    const parentEntity =
        (selectorEntity?.target_entity as ContentEntity | undefined) ??
        resolveEntityFromCache(
            params.contentEntitiesById,
            selectorEntity?.target_id,
        ) ??
        resolveAnnotationReferenceEntityFromCache({
            cache: params.contentEntitiesById,
            annotationId: params.annotation.id,
            relatedContentIds: params.referenceIds,
        })
    if (
        parentEntity == null ||
        parentEntity.type === 'selector' ||
        parentEntity.type === 'annotation'
    ) {
        return null
    }
    const selectorId = selectorEntity?.id
    const url =
        parentEntity.type === 'pdf'
            ? getViewerUrlForContentEntity(parentEntity, params.runtimeConfig, {
                  selectorId,
              })
            : getContentEntityUrl(parentEntity, params.runtimeConfig, {
                  userId: params.userId,
                  getPublicImageUrl,
                  getParentEntity: (id) =>
                      resolveEntityFromCache(params.contentEntitiesById, id),
                  getRelatedContentIds: params.getRelatedContentIds,
              })
    if (!url) {
        return null
    }
    return {
        url,
        savedUrl: parentEntity.type === 'pdf' ? undefined : url,
        selectorId,
    }
}
const hasQuotedContentReference = (entity: ContentEntity): boolean =>
    hasTwitterQuoteReference(entity) ||
    (entity.type === 'linkedin' &&
        typeof (entity as LinkedInContentEntity).quote_post === 'string' &&
        (entity as LinkedInContentEntity).quote_post!.trim().length > 0)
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
type UniversalResultCardDependencyProps =
    | {
          useExplicitDataOnly: true
          context: ExtUIContextType
      }
    | {
          useExplicitDataOnly: true
          services: ExtUIContextType['services']
          context?: ExtUIContextType
      }
    | {
          useExplicitDataOnly?: false
          context?: ExtUIContextType
      }
type UniversalResultCardBaseProps = ResultCardDataProps & {
    contentId?: string
    selectionContentId?: string
    entity?: SearchResultEntity
    currentContentEntityId?: string
    suppressedAnnotationReferenceEntityIds?: string[]
    actions?: ResultCardActions
    index?: number
    disableActions?: boolean
    suppressActionControls?: boolean
    selectOnlyInteractions?: boolean
    query?: string
    snippets?: SearchSnippet[]
    viewMode?: ResultCardViewMode
    annotationHydrationState?: ResultCardAnnotationHydrationState
    selectionMode?: ResultCardSelectionModeSource
    isMultiSelected?: boolean
    hasFocusedResult?: boolean
    uiContext?: 'notes' | 'search-results'
    previewMode?: SearchResultPreviewMode
    disableClickToExpand?: boolean
    forceExpanded?: boolean
    isAnnotationEditing?: boolean
    /** Without the card's own surface, for a popup that is the card. */
    frameless?: boolean
    annotationEditorId?: string
    annotationEditorRef?: Ref<MemexEditorRef>
    onAnnotationEditConfirm?: (options?: EditorConfirmEditOptions) => void
    onAnnotationEditCancel?: () => void
    contentHeader?: ReactNode
    suppressAnnotationAuthorHeader?: boolean
    footerHeader?: ReactNode
    footerActions?: ReactNode
    stickyMetadataFooter?: boolean
    footerOverride?: ReactNode
    customActionItems?: ReactNode
    customMobileActionItems?: ReactNode
    isSharedSearchMode?: boolean
    hideMetadataFooter?: boolean
    onClick?: ResultCardProps['onClick']
    onDoubleClick?: (e?: MouseEvent) => void
    onSegmentClick?: (offset: number) => void
    /** The URL a click on the card opens; the card then renders a link to it. */
    getLinkUrl?: () => string | null
    onEdit?: () => void
    shrinkMode?: ResultCardShrinkMode
    collapsedTextLines?: number
    widthMeasurementKey?: number
    heightMeasurementKey?: string
    onFrameElementChange?: (element: HTMLDivElement | null) => void
    onResultCardHeightMayChange?: ResultCardHeightChangeHandler
    annotationContentReadinessKey?: string
    onAnnotationContentReady?: (readinessKey: string) => void
    bookTitleSectionVisibility?: BookTitleSectionVisibility
    bookCoverImageSourceMode?: CachedImageSourceMode
    [key: string]: unknown
}
export type UniversalResultCardProps = UniversalResultCardBaseProps &
    UniversalResultCardDependencyProps
export type UniversalResultCardResolvedProps = UniversalResultCardBaseProps & {
    context?: ExtUIContextType
}
export type ResultCardContentRenderParams = {
    isCompact: boolean
    isCardExpanded: boolean
    isPreviewCollapsed: boolean
    textBodyRef: Ref<HTMLDivElement>
    isTextBodyClamped: boolean
    collapsedTextLines: number
    listMetadataTags?: ReactNode
    onShrinkMeasurementPending: () => void
    onContentReadyForShrinkMeasurement: () => void
}
export type ResultCardChildren =
    | ReactNode
    | ((params: ResultCardContentRenderParams) => ReactNode)
export type ResultCardHeightChangeHandler = (
    key: string,
    reason?: 'expanded' | 'collapsed' | 'tags',
) => void
export type ResultCardShrinkMode =
    | 'fixed-card'
    | 'text-body'
    | 'annotation-preview'
    | 'none'

const UniversalResultCardWithInjectedContext = (
    props: UniversalResultCardResolvedProps,
) => {
    const globalLogic = props.globalLogic ?? props.context?.globalLogic
    const hasContext = props.context != null
    return globalLogic ? (
        <ResultCardObserver
            globalLogic={globalLogic}
            entityId={props.entity?.id ?? props.contentId}
            observe={{
                contentEntities:
                    hasContext && props.contentEntitiesById == null,
                referencesByContentEntityId:
                    hasContext && props.referencesByContentEntityId == null,
                currentUserId: hasContext && props.currentUserId == null,
                deviceInfo: hasContext && props.deviceInfo == null,
            }}
        >
            {(observedState) => (
                <UniversalResultCardContent
                    {...props}
                    observedState={observedState}
                />
            )}
        </ResultCardObserver>
    ) : (
        <UniversalResultCardContent {...props} observedState={{}} />
    )
}

const UniversalResultCardContent = ({
    observedState,
    contentId,
    selectionContentId,
    entity: passedEntity,
    currentContentEntityId,
    suppressedAnnotationReferenceEntityIds,
    actions,
    index = 0,
    disableActions = false,
    suppressActionControls = false,
    selectOnlyInteractions = false,
    query = '',
    snippets: resultSnippets,
    viewMode,
    annotationHydrationState,
    selectionMode,
    isMultiSelected = false,
    hasFocusedResult = false,
    uiContext = 'search-results',
    previewMode = 'chunks',
    disableClickToExpand = false,
    bookTitleSectionVisibility = 'hover',
    bookCoverImageSourceMode = 'resolved',
    context,
    ...props
}: UniversalResultCardResolvedProps & {
    observedState: ResultCardObservedState
}) => {
    const { referenceResolutionState } = useMemexEditorContext()
    const { browserNavigation } = useFrontendApp().services
    const uiCapabilities = useUICapabilities()
    const services = props.services ?? context?.services
    const bgModules = props.bgModules ?? context?.bgModules
    const events = props.events ?? context?.events
    const globalLogic = props.globalLogic ?? context?.globalLogic
    const rawContentEntitiesById =
        props.contentEntitiesById ?? observedState.contentEntities ?? {}
    const rawResolvedEntity =
        passedEntity ||
        (contentId
            ? resolveEntityFromCache(rawContentEntitiesById, contentId)
            : undefined)
    const addContentEntitiesToCache =
        props.addContentEntitiesToCache ??
        ((entities: ContentEntity[]) =>
            globalLogic?.addContentEntitiesToCache(entities))
    const displayContext = props.displayContext as
        | SearchLogicDependencies['displayContext']
        | undefined
    const openVideoMiniPlayer =
        props.openVideoMiniPlayer ?? globalLogic?.openVideoMiniPlayer
    const emitEvent =
        props.emitEvent ?? ((event) => events?.emitDetached(event))
    const logicInputs1: ConstructorParameters<
        typeof UniversalResultCardViewLogic
    >[0]['initialInputs'] = {
        resolvedEntityKey: `${rawResolvedEntity?.id ?? ''}:${rawResolvedEntity?.updated_at ?? ''}`,
        passedEntity,
        contentId,
        rawContentEntitiesById,
        searchBgModule: bgModules?.search,
        errorHandling: bgModules?.errorHandling,
        addContentEntitiesToCache,
        displayContext,
        emitEvent,
        onSegmentClick: props.onSegmentClick,
        openVideoMiniPlayer,
    }
    const { logic: viewLogic, state: viewState } = useLogic({
        LogicClass: UniversalResultCardViewLogic,
        deps: { services: { browserNavigation }, storage: {}, api: {} },
        inputs: logicInputs1,
    })
    const loadedContentEntitiesById = viewState.loadedContentEntitiesById
    const contentEntitiesById = (() => ({
        ...rawContentEntitiesById,
        ...loadedContentEntitiesById,
    }))()
    const referencesByContentEntityId =
        props.referencesByContentEntityId ??
        observedState.referencesByContentEntityId ??
        {}
    const currentUserId = props.currentUserId ?? observedState.currentUserId
    const deviceInfo = props.deviceInfo ?? observedState.deviceInfo
    const searchResultDateFormat =
        props.searchResultDateFormat ?? observedState.searchResultDateFormat
    const shadowRoot = props.shadowRoot ?? context?.shadowRoot
    const hasShadowRoot = props.hasShadowRoot ?? shadowRoot != null
    const onRequestModeChange = props.onRequestModeChange
    const contentEntityResolver =
        props.contentEntityResolver ??
        // oxlint-disable-next-line memex-logic/logic-render-reads -- one resolver per global Logic, which reads that Logic's state when it is called; keyed on the Logic, so it cannot go stale.
        viewLogic.getFallbackContentEntityResolver(globalLogic)
    const cardDataProps: ResultCardDataProps = {
        services,
        bgModules,
        events,
        globalLogic,
        contentEntitiesById,
        referencesByContentEntityId,
        tagEntitiesById: props.tagEntitiesById,
        currentUserId,
        deviceInfo,
        searchResultDateFormat,
        hasShadowRoot,
        shadowRoot,
        addContentEntitiesToCache,
        openVideoMiniPlayer,
        emitEvent,
        onRequestModeChange,
        contentEntityResolver,
    }
    const readOnlyEditorRuntime = useScopedResultEditorRuntime({
        uiCapabilities,
        services,
        bgModules,
        events,
        globalLogic,
        shadowRoot,
        contentEntitiesById,
        referencesByContentEntityId,
        tagEntitiesById: props.tagEntitiesById ?? {},
        currentUserId,
        currentContentEntity: observedState.currentContentEntity,
        deviceInfo,
    })
    const resolvedEntity =
        passedEntity ||
        (contentId
            ? resolveEntityFromCache(contentEntitiesById, contentId)
            : undefined)
    const entity = viewState.polledEntity ?? resolvedEntity
    const selectionActionContentId = selectionContentId ?? entity?.id
    const effectiveSearchEntity = entity as SearchResultEntity | undefined
    const effectivePdfStatus =
        effectiveSearchEntity != null
            ? getPdfIngestionStatus(effectiveSearchEntity)
            : undefined
    const passedAddContentEntitiesToCache = props.addContentEntitiesToCache
    // Effect: interval timer that polls the indexing status of a PDF while it is being indexed.
    useEffect(() => {
        if (
            effectiveSearchEntity?.type !== 'pdf' ||
            effectiveSearchEntity.pendingPdfImport?.status === 'uploading' ||
            !isPdfIndexingStatusInProgress(effectivePdfStatus) ||
            bgModules?.pageInteractions?.getContentEntities == null
        ) {
            return
        }
        let isCancelled = false
        const contentId = effectiveSearchEntity.id
        const cacheEntities =
            passedAddContentEntitiesToCache ??
            (globalLogic != null
                ? (entities: ContentEntity[]) =>
                      globalLogic.addContentEntitiesToCache(entities)
                : undefined)
        const intervalId = window.setInterval(() => {
            void viewLogic.pollPdfIndexingStatus({
                bgModules,
                contentId,
                isCancelled: () => isCancelled,
                addContentEntitiesToCache: cacheEntities,
            })
        }, 5000)
        return () => {
            isCancelled = true
            window.clearInterval(intervalId)
        }
    }, [
        viewLogic,
        passedAddContentEntitiesToCache,
        globalLogic,
        bgModules,
        effectiveSearchEntity?.id,
        effectivePdfStatus,
        effectiveSearchEntity?.pendingPdfImport?.status,
        effectiveSearchEntity?.type,
    ])
    if (!entity) {
        const isReferenceLoading = referenceResolutionState === 'loading'
        return (
            <div className="flex items-center gap-2 p-2">
                {isReferenceLoading && <Spinner className="size-3" />}
                <span>
                    {isReferenceLoading
                        ? 'Loading reference...'
                        : 'Reference not found'}
                </span>
            </div>
        )
    }
    const commonProps = {
        entity,
        resultActions: actions,
        index,
        isSelected: props.isSelected || false,
        onClick: props.onClick || (() => {}),
        onDoubleClick: props.onDoubleClick,
        onEdit: props.onEdit,
        onDelete: props.onDelete,
    }
    let children: ResultCardChildren = null
    let media: ReactNode = null
    let beforeTags: ReactNode = null
    let footerActions: ReactNode = props.footerActions as ReactNode
    let shouldRenderDatePillInMetadataFooterForList = false
    let actionsPosition: 'center-right' | 'top-right' = 'center-right'
    let tooltip: string | undefined = props.tooltip as string | undefined
    let shrinkMode: ResultCardShrinkMode =
        (props.shrinkMode as ResultCardShrinkMode | undefined) ?? 'none'
    let collapsedTextLines = props.collapsedTextLines as number | undefined
    let fixedCollapsedHeight = props.fixedCollapsedHeight as number | undefined
    let forceShrinkable = false
    let forceOverlayMetadataFooter = false
    let useOverlayCollapseControl = false
    let wrapListContentColumn = true
    let preserveTagsWhenShrunk = false
    let suppressRowMediaPlaceholder = false
    let usesNestedRowMediaSlots = false
    let pretextTextBody: ResultCardTextBodyLayout | null | undefined
    let forceExpandedFromContentRenderSpec = false
    let annotationPreviewShrinkMetadata:
        | {
              isShrinkable: boolean
          }
        | undefined
    let cardOnClick = props.onClick || (() => {})
    const rawChunkMatches = (entity as SearchResultEntity).searchChunkMatches
    const shouldShowChunkPreviews =
        previewMode === 'chunks' && query.trim().length > 0
    const snippets = shouldShowChunkPreviews
        ? getResultCardSnippets({
              propsSnippets: resultSnippets,
          })
        : []
    const previewChunkMatches = shouldShowChunkPreviews
        ? rawChunkMatches
        : undefined
    const matchedMediaIndices = getMatchedMediaIndices(rawChunkMatches)
    const hasImageBackedMatch = hasImageBackedChunkMatch(rawChunkMatches)
    const getCopyContext = () => ({
        entity,
        services,
        bgModules,
        contentEntitiesById: effectiveSearchEntity?.hasStreamedBrowseDetails
            ? (contentEntityResolver?.getContentEntitiesById() ??
              contentEntitiesById)
            : contentEntitiesById,
        referencesByContentEntityId:
            effectiveSearchEntity?.hasStreamedBrowseDetails
                ? (contentEntityResolver?.getReferencesByContentEntityId() ??
                  referencesByContentEntityId)
                : referencesByContentEntityId,
        currentUserId,
    })
    const getCopyResultText = () =>
        viewLogic.getCopyResultText(getCopyContext())
    const copyResult = () => viewLogic.copyResult(getCopyContext())
    const copyEmbeddedNoteLink = async (): Promise<boolean> => {
        if (entity.type !== 'annotation') {
            return false
        }
        return viewLogic.copyEmbeddedNoteLink({
            entity,
            bgModules,
            clipboard: services?.clipboard,
        })
    }
    const pendingImageUpload = (entity as SearchResultEntity).pendingImageUpload
    const isPendingSearchEntry =
        (entity as SearchResultEntity).fakeType === 'pending-search-entry'
    const pendingSearchEntryLoadState =
        (entity as SearchResultEntity).pendingSearchEntryLoadState ?? 'running'
    const pendingSearchEntryDisplay =
        (entity as SearchResultEntity).pendingSearchEntryDisplay ??
        'placeholder'
    const pendingSearchEntryErrorMessage = (entity as SearchResultEntity)
        .pendingSearchEntryErrorMessage
    const pendingSearchEntryFailedUrlInboxEntryId = (
        entity as SearchResultEntity
    ).pendingSearchEntryFailedUrlInboxEntryId
    const shouldRenderPendingSearchEntryEntity =
        isPendingSearchEntry && pendingSearchEntryDisplay === 'entity'
    const shouldShowPendingAuthorImageLoading =
        shouldRenderPendingSearchEntryEntity &&
        pendingSearchEntryLoadState === 'running' &&
        (entity as SearchResultEntity)
            .pendingSearchEntryShowAuthorImageLoading === true
    const contentRenderSpec = renderResultCardContentForType({
        entity,
        props,
        cardDataProps,
        actions,
        query,
        viewMode,
        uiContext,
        previewMode,
        snippets: snippets ?? [],
        previewChunkMatches,
        matchedMediaIndices,
        hasImageBackedMatch,
        pendingImageUpload,
        isPendingSearchEntry,
        pendingSearchEntryLoadState,
        pendingSearchEntryDisplay,
        pendingSearchEntryErrorMessage,
        pendingSearchEntryFailedUrlInboxEntryId,
        shouldRenderPendingSearchEntryEntity,
        shouldShowPendingAuthorImageLoading,
        isStreamingImport:
            observedState.isSavingEntity === true && !isPendingSearchEntry,
        bgModules,
        runtimeConfig: services!.runtimeConfig,
        searchResultDateFormat,
        contentEntitiesById,
        referencesByContentEntityId,
        currentUserId,
        currentContentEntityId,
        readOnlyEditorRuntime,
        contentEntityResolver,
        suppressedAnnotationReferenceEntityIds,
        annotationHydrationState,
        openChatThread: viewLogic.openChatThread,
        handleYoutubeSegmentClick: viewLogic.handleYoutubeSegmentClick,
        bookTitleSectionVisibility,
        bookCoverImageSourceMode,
        quotedContentLoad: {
            referenceId: viewState.quoteLoadReferenceId,
            state: viewState.quoteLoadState,
        },
        initialShrinkMode: shrinkMode,
        initialCollapsedTextLines: collapsedTextLines,
        initialTooltip: tooltip,
        initialCardOnClick: cardOnClick,
        NestedResultCard: ResultCardWithInjectedContext,
    })
    if (contentRenderSpec.returnNull) {
        return null
    }
    if ('children' in contentRenderSpec) {
        children = contentRenderSpec.children
    }
    if ('media' in contentRenderSpec) {
        media = contentRenderSpec.media
    }
    if ('beforeTags' in contentRenderSpec) {
        beforeTags = contentRenderSpec.beforeTags
    }
    if ('footerActions' in contentRenderSpec) {
        footerActions = contentRenderSpec.footerActions
    }
    if ('shouldRenderDatePillInMetadataFooterForList' in contentRenderSpec) {
        shouldRenderDatePillInMetadataFooterForList =
            contentRenderSpec.shouldRenderDatePillInMetadataFooterForList ??
            false
    }
    if ('actionsPosition' in contentRenderSpec) {
        actionsPosition = contentRenderSpec.actionsPosition ?? actionsPosition
    }
    if ('tooltip' in contentRenderSpec) {
        tooltip = contentRenderSpec.tooltip
    }
    if ('shrinkMode' in contentRenderSpec) {
        shrinkMode = contentRenderSpec.shrinkMode ?? shrinkMode
    }
    if ('collapsedTextLines' in contentRenderSpec) {
        collapsedTextLines = contentRenderSpec.collapsedTextLines
    }
    if ('fixedCollapsedHeight' in contentRenderSpec) {
        fixedCollapsedHeight = contentRenderSpec.fixedCollapsedHeight
    }
    if ('forceShrinkable' in contentRenderSpec) {
        forceShrinkable = contentRenderSpec.forceShrinkable ?? false
    }
    if ('forceExpanded' in contentRenderSpec) {
        forceExpandedFromContentRenderSpec =
            contentRenderSpec.forceExpanded ?? false
    }
    if ('forceOverlayMetadataFooter' in contentRenderSpec) {
        forceOverlayMetadataFooter =
            contentRenderSpec.forceOverlayMetadataFooter ?? false
    }
    if ('useOverlayCollapseControl' in contentRenderSpec) {
        useOverlayCollapseControl =
            contentRenderSpec.useOverlayCollapseControl ?? false
    }
    if ('wrapListContentColumn' in contentRenderSpec) {
        wrapListContentColumn = contentRenderSpec.wrapListContentColumn ?? true
    }
    if ('preserveTagsWhenShrunk' in contentRenderSpec) {
        preserveTagsWhenShrunk =
            contentRenderSpec.preserveTagsWhenShrunk ?? false
    }
    if ('suppressRowMediaPlaceholder' in contentRenderSpec) {
        suppressRowMediaPlaceholder =
            contentRenderSpec.suppressRowMediaPlaceholder ?? false
    }
    if ('usesNestedRowMediaSlots' in contentRenderSpec) {
        usesNestedRowMediaSlots =
            contentRenderSpec.usesNestedRowMediaSlots ?? false
    }
    if ('pretextTextBody' in contentRenderSpec) {
        pretextTextBody = contentRenderSpec.pretextTextBody
    }
    if ('annotationPreviewShrinkMetadata' in contentRenderSpec) {
        annotationPreviewShrinkMetadata =
            contentRenderSpec.annotationPreviewShrinkMetadata
    }
    if ('cardOnClick' in contentRenderSpec) {
        cardOnClick = contentRenderSpec.cardOnClick ?? cardOnClick
    }
    const groupedParentResultId =
        entity.type === 'annotation'
            ? (entity as SearchResultEntity).groupedParentResultId
            : undefined
    if (groupedParentResultId) {
        const groupedParentEntity = resolveAnnotationReferenceEntityFromCache({
            cache: contentEntitiesById,
            annotationId: entity.id,
            relatedContentIds: [groupedParentResultId],
        })
        const groupedParentHeaderText =
            getAnnotationReferenceHeaderText(groupedParentEntity)
        const annotationChildren = children
        children = (renderParams) => (
            <>
                {groupedParentEntity && groupedParentHeaderText ? (
                    <div
                        data-testid="grouped-annotation-parent-header"
                        data-result-card-mobile-action-target="true"
                        className={cn(
                            "flex items-center gap-3 w-full box-border p-2 [.result-card-frame[data-view-mode='list']_&[data-social-author-header='true']]:pb-1.5",
                            cn(cn('gap-2'), undefined),
                        )}
                    >
                        <ReferenceHeaderIcon
                            entity={groupedParentEntity}
                            bgModules={bgModules}
                            runtimeConfig={services!.runtimeConfig}
                        />
                        <div
                            data-result-card-mobile-action-target="true"
                            className={cn(
                                'text-base text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0',
                            )}
                        >
                            {groupedParentHeaderText}
                        </div>
                    </div>
                ) : (
                    <div
                        data-testid="grouped-annotation-parent-header-loading"
                        data-result-card-mobile-action-target="true"
                        className={cn(
                            "flex items-center gap-3 w-full box-border p-2 [.result-card-frame[data-view-mode='list']_&[data-social-author-header='true']]:pb-1.5",
                            cn(cn('gap-2'), 'pointer-events-none', undefined),
                        )}
                    >
                        <Skeleton className="size-4.5 flex-none" />
                        <Skeleton className="w-2/3 max-w-70 h-3" />
                    </div>
                )}
                {typeof annotationChildren === 'function'
                    ? annotationChildren(renderParams)
                    : annotationChildren}
            </>
        )
    }
    if (viewMode === 'list' && media == null && !suppressRowMediaPlaceholder) {
        media = <RowMediaPlaceholder entityType={entity.type} />
    }
    if (
        shouldRenderPendingSearchEntryEntity &&
        pendingSearchEntryLoadState === 'running'
    ) {
        tooltip = 'Processing saved content'
        if (beforeTags == null) {
            beforeTags = (
                <Badge
                    render={createElement('div')}
                    className={cn(
                        'shrink-0',
                        undefined,
                        'cursor-default',
                        '',
                        undefined,
                        undefined,
                    )}
                >
                    <Spinner className="size-3" />
                    <span>Processing</span>
                </Badge>
            )
        }
    }
    const kindleImportSaveState = (entity as SearchResultEntity)
        .kindleImportSaveState
    if (kindleImportSaveState === 'saving') {
        tooltip = 'Saving Kindle import'
        if (beforeTags == null) {
            beforeTags = (
                <Badge
                    render={createElement('div')}
                    className={cn(
                        'shrink-0',
                        undefined,
                        'cursor-default',
                        '',
                        undefined,
                        undefined,
                    )}
                >
                    <Spinner className="size-3" />
                    <span>Saving</span>
                </Badge>
            )
        }
    } else if (kindleImportSaveState === 'error' && beforeTags == null) {
        beforeTags = (
            <Badge
                title={getNativeTitle(
                    (entity as SearchResultEntity).kindleImportSaveError,
                )}
                render={createElement('div')}
                className={cn('shrink-0', undefined)}
            >
                {'Save failed'}
            </Badge>
        )
    } else if (kindleImportSaveState === 'skipped' && beforeTags == null) {
        beforeTags = (
            <Badge
                title={getNativeTitle(
                    (entity as SearchResultEntity).kindleImportSaveError,
                )}
                render={createElement('div')}
                className={cn('shrink-0', undefined)}
            >
                {'Skipped'}
            </Badge>
        )
    }
    const annotationShrinkReferenceIds =
        entity.type === 'annotation'
            ? mergeReferenceIds(
                  getContentEntityReferenceIds(
                      referencesByContentEntityId[entity.id]?.contentEntityIds,
                  ),
                  getAnnotationEditorReferenceIds(entity.content),
              )
            : []
    const hasUnresolvedAnnotationShrinkReference =
        entity.type === 'annotation' &&
        annotationShrinkReferenceIds.some(
            (referenceId) =>
                resolveEntityFromCache(contentEntitiesById, referenceId) ==
                null,
        )
    const annotationReferenceMeasurementKey =
        entity.type === 'annotation'
            ? getAnnotationReferencedContentMeasurementKey({
                  inlineReferenceIds: annotationShrinkReferenceIds,
                  relatedContentIds: annotationShrinkReferenceIds,
              })
            : ''
    const shrinkMeasurementHydrationKey =
        entity.type === 'annotation' ? '' : (annotationHydrationState ?? '')
    const shrinkMeasurementKey = [
        entity.id,
        entity.type,
        entity.updated_at ?? '',
        previewMode,
        viewMode ?? '',
        query.trim(),
        media == null ? 'no-media' : 'media',
        shrinkMode,
        props.widthMeasurementKey ?? '',
        shrinkMeasurementHydrationKey,
        annotationReferenceMeasurementKey,
        (snippets ?? []).join('\u001f'),
    ].join('|')
    if (effectiveSearchEntity?.relevanceScore != null) {
        beforeTags = (
            <>
                <Badge
                    variant="secondary"
                    title={
                        effectiveSearchEntity.relevanceExplanation ??
                        `Relevance ${effectiveSearchEntity.relevanceScore} of 5`
                    }
                    aria-label={`Relevance ${effectiveSearchEntity.relevanceScore} of 5`}
                >
                    {effectiveSearchEntity.relevanceScore}/5 relevant
                </Badge>
                {beforeTags}
            </>
        )
    }
    return (
        <ResultCard
            {...cardDataProps}
            key={entity.id}
            {...commonProps}
            isSelected={(props.isSelected as boolean) || false}
            onClick={cardOnClick}
            getLinkUrl={props.getLinkUrl}
            onEdit={props.onEdit as (() => void) | undefined}
            onDelete={props.onDelete as () => void}
            onCopy={copyResult}
            getCopyText={getCopyResultText}
            onCopyEmbedLink={copyEmbeddedNoteLink}
            actionsPosition={actionsPosition}
            tooltip={tooltip || `Saved ${formatDateTime(entity.created_at)}`}
            beforeTags={beforeTags}
            afterTags={props.afterTags as ReactNode}
            media={media}
            selectionContentId={selectionActionContentId}
            disableActions={disableActions}
            suppressActionControls={suppressActionControls}
            selectOnlyInteractions={selectOnlyInteractions}
            dashboardViewType={
                props.dashboardViewType as DashboardViewType | undefined
            }
            displayContext={displayContext}
            uploadState={pendingImageUpload}
            uiContext={uiContext}
            viewMode={viewMode}
            shrinkMode={shrinkMode}
            collapsedTextLines={collapsedTextLines}
            preserveTagsWhenShrunk={preserveTagsWhenShrunk}
            fixedCollapsedHeight={fixedCollapsedHeight}
            forceShrinkable={forceShrinkable}
            annotationHydrationState={annotationHydrationState}
            widthMeasurementKey={
                props.widthMeasurementKey as number | undefined
            }
            heightMeasurementKey={
                props.heightMeasurementKey as string | undefined
            }
            maxExpandedHeight={props.maxExpandedHeight}
            onFrameElementChange={
                props.onFrameElementChange as
                    | ((element: HTMLDivElement | null) => void)
                    | undefined
            }
            onResultCardHeightMayChange={
                props.onResultCardHeightMayChange as
                    | ResultCardHeightChangeHandler
                    | undefined
            }
            disableClickToExpand={disableClickToExpand}
            forceExpanded={
                (props.forceExpanded as boolean | undefined) ||
                forceExpandedFromContentRenderSpec
            }
            contentHeader={props.contentHeader as ReactNode}
            suppressAnnotationAuthorHeader={
                props.suppressAnnotationAuthorHeader as boolean | undefined
            }
            footerHeader={props.footerHeader as ReactNode}
            footerActions={footerActions}
            stickyMetadataFooter={
                props.stickyMetadataFooter as boolean | undefined
            }
            footerOverride={props.footerOverride as ReactNode}
            forceOverlayMetadataFooter={forceOverlayMetadataFooter}
            shouldRenderDatePillInMetadataFooterForList={
                shouldRenderDatePillInMetadataFooterForList
            }
            wrapListContentColumn={wrapListContentColumn}
            usesNestedRowMediaSlots={usesNestedRowMediaSlots}
            customActionItems={props.customActionItems as ReactNode}
            customMobileActionItems={props.customMobileActionItems as ReactNode}
            isSharedSearchMode={props.isSharedSearchMode as boolean | undefined}
            hideMetadataFooter={
                (entity as SearchResultEntity).fakeType === 'add-everything' ||
                (entity as SearchResultEntity).fakeType ===
                    'add-current-page' ||
                (props.hideMetadataFooter as boolean | undefined)
            }
            alignContentToStart={hasQuotedContentReference(entity)}
            gateQuotedTweetExpansion={hasQuotedContentReference(entity)}
            useOverlayCollapseControl={useOverlayCollapseControl}
            selectionMode={selectionMode}
            isMultiSelected={isMultiSelected}
            hasFocusedResult={hasFocusedResult}
            isAnnotationEditing={
                props.isAnnotationEditing as boolean | undefined
            }
            frameless={props.frameless as boolean | undefined}
            useExplicitDataOnly={
                props.useExplicitDataOnly as boolean | undefined
            }
            annotationPreviewShrinkMetadata={annotationPreviewShrinkMetadata}
            pretextTextBody={pretextTextBody}
            shrinkMeasurementKey={shrinkMeasurementKey}
        >
            {children}
        </ResultCard>
    )
}
const UniversalResultCardWithHook = (props: UniversalResultCardProps) => {
    const context = useUIContext()
    return (
        <UniversalResultCardWithInjectedContext
            {...props}
            context={(props.context as ExtUIContextType | undefined) ?? context}
        />
    )
}
export const UniversalResultCard = (props: UniversalResultCardProps) => {
    const providedContext = props.context
    if (providedContext != null) {
        return (
            <UniversalResultCardWithInjectedContext
                {...props}
                context={providedContext}
            />
        )
    }
    if (props.useExplicitDataOnly === true) {
        return <UniversalResultCardWithInjectedContext {...props} />
    }
    return <UniversalResultCardWithHook {...props} />
}
function resolveAnnotationMobileMemexOpenTarget(params: {
    entity: SearchResultEntity
    getActionReferences: () => {
        contentEntitiesById: Record<string, ContentEntity>
        referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
    }
    currentUserId: string | undefined
    runtimeConfig: NonNullable<ExtUIContextType['services']>['runtimeConfig']
}) {
    if (params.entity.type !== 'annotation') {
        return null
    }
    const actionReferences = params.getActionReferences()
    return getAnnotationMobileMemexOpenTarget({
        annotation: params.entity as AnnotationEntity,
        referenceIds: getContentEntityReferenceIds(
            actionReferences.referencesByContentEntityId[params.entity.id]
                ?.contentEntityIds,
        ),
        contentEntitiesById: actionReferences.contentEntitiesById,
        userId: params.currentUserId,
        runtimeConfig: params.runtimeConfig,
        getRelatedContentIds: (id) =>
            getContentEntityReferenceIds(
                actionReferences.referencesByContentEntityId[id]
                    ?.contentEntityIds,
            ),
    })
}

type ResultCardProps = ResultCardDataProps & {
    entity: SearchResultEntity
    selectionContentId?: string
    children: ResultCardChildren
    isSelected?: boolean
    onClick: (e?: MouseEvent) => void
    getLinkUrl?: () => string | null
    onDoubleClick?: (e?: MouseEvent) => void
    onEdit?: () => void
    onDelete?: () => void
    onCopy?: () => Promise<boolean>
    getCopyText?: () => Promise<string | null>
    onCopyEmbedLink?: () => Promise<boolean>
    tooltip?: string
    actions?: ReactNode
    resultActions?: ResultCardActions
    beforeTags?: ReactNode
    afterTags?: ReactNode
    media?: ReactNode
    actionsPosition?: 'center-right' | 'top-right'
    uiContext?: 'notes' | 'search-results'
    displayContext?: SearchLogicDependencies['displayContext']
    viewMode?: ResultCardViewMode
    selectionMode?: ResultCardSelectionModeSource
    isMultiSelected?: boolean
    hasFocusedResult?: boolean
    index?: number
    disableActions?: boolean
    suppressActionControls?: boolean
    selectOnlyInteractions?: boolean
    dashboardViewType?: DashboardViewType
    uploadState?: SearchResultEntity['pendingImageUpload']
    shrinkMeasurementKey: string
    shrinkMode?: ResultCardShrinkMode
    collapsedTextLines?: number
    preserveTagsWhenShrunk?: boolean
    annotationHydrationState?: ResultCardAnnotationHydrationState
    widthMeasurementKey?: number
    heightMeasurementKey?: string
    fixedCollapsedHeight?: number
    forceShrinkable?: boolean
    maxExpandedHeight?: string
    onFrameElementChange?: (element: HTMLDivElement | null) => void
    onResultCardHeightMayChange?: ResultCardHeightChangeHandler
    disableClickToExpand?: boolean
    forceExpanded?: boolean
    footerHeader?: ReactNode
    footerActions?: ReactNode
    stickyMetadataFooter?: boolean
    footerOverride?: ReactNode
    forceOverlayMetadataFooter?: boolean
    shouldRenderDatePillInMetadataFooterForList?: boolean
    wrapListContentColumn?: boolean
    usesNestedRowMediaSlots?: boolean
    customActionItems?: ReactNode
    customMobileActionItems?: ReactNode
    isSharedSearchMode?: boolean
    contentHeader?: ReactNode
    suppressAnnotationAuthorHeader?: boolean
    hideMetadataFooter?: boolean
    alignContentToStart?: boolean
    useOverlayCollapseControl?: boolean
    disableExpandControls?: boolean
    gateQuotedTweetExpansion?: boolean
    reserveFixedCollapsedHeight?: boolean
    isAnnotationEditing?: boolean
    frameless?: boolean
    annotationPreviewShrinkMetadata?: {
        isShrinkable: boolean
    }
    /** The text body's layout, so the shrink state is known before the first render. */
    pretextTextBody?: ResultCardTextBodyLayout | null
    /** The shrink state, when its parent knows it before the first render. */
    precalculatedShrinkable?: boolean
    providedContext?: ExtUIContextType
    useExplicitDataOnly?: boolean
}
export type ResultCardResolvedProps = ResultCardProps & {
    providedContext?: ExtUIContextType
}
export const ResultCardWithInjectedContext = (
    props: ResultCardResolvedProps,
) => {
    const globalLogic = props.providedContext?.globalLogic ?? props.globalLogic
    const hasContext = props.providedContext != null
    return globalLogic ? (
        <ResultCardObserver
            globalLogic={globalLogic}
            entityId={props.entity?.id}
            observe={{
                contentEntities:
                    hasContext && props.contentEntitiesById == null,
                referencesByContentEntityId:
                    hasContext && props.referencesByContentEntityId == null,
                currentUserId: hasContext && props.currentUserId == null,
                deviceInfo: hasContext && props.deviceInfo == null,
                contentProcessingByEntityId: hasContext,
                usersById: hasContext,
            }}
        >
            {(observedState) => (
                <ResultCardContent {...props} observedState={observedState} />
            )}
        </ResultCardObserver>
    ) : (
        <ResultCardContent {...props} observedState={{}} />
    )
}

type ResultCardShortcutActionSetting = {
    id: string
    config: { enabled?: boolean; shortcut: KeyboardShortcut }
}
function getConfiguredResultCardActionShortcut(
    shortcutActions: readonly ResultCardShortcutActionSetting[],
    actionId: ShortcutActionId,
): KeyboardShortcut | null {
    if (!RESULT_CARD_MENU_SHORTCUT_ACTION_IDS.has(actionId)) {
        return null
    }
    const shortcutAction = shortcutActions.find(
        (action) => action.id === actionId,
    )
    if (shortcutAction?.config.enabled !== true) {
        return null
    }
    return shortcutAction.config.shortcut
}
function getConfiguredResultCardActionHotkey(
    shortcutActions: readonly ResultCardShortcutActionSetting[],
    actionId: ShortcutActionId,
): string[] {
    const shortcut = getConfiguredResultCardActionShortcut(
        shortcutActions,
        actionId,
    )
    if (shortcut == null) {
        return []
    }
    return shortcut.slice(1)
}
const ResultCardContent = ({
    observedState,
    providedContext,
    services: passedServices,
    contentEntitiesById: passedContentEntitiesById,
    referencesByContentEntityId: passedReferencesByContentEntityId,
    tagEntitiesById: passedTagEntitiesById,
    currentUserId: passedCurrentUserId,
    deviceInfo: passedDeviceInfo,
    searchResultDateFormat: passedSearchResultDateFormat,
    hasShadowRoot: passedHasShadowRoot,
    shadowRoot,
    contentEntityResolver,
    addContentEntitiesToCache,
    bgModules,
    globalLogic: passedGlobalLogic,
    emitEvent,
    entity,
    selectionContentId,
    children,
    isSelected,
    onClick,
    getLinkUrl,
    onDoubleClick,
    onEdit,
    onDelete,
    onCopy,
    getCopyText,
    onCopyEmbedLink,
    tooltip,
    resultActions,
    beforeTags,
    afterTags,
    media,
    actionsPosition = 'center-right',
    uiContext,
    displayContext,
    viewMode,
    selectionMode,
    isMultiSelected,
    hasFocusedResult,
    index,
    disableActions,
    suppressActionControls = false,
    selectOnlyInteractions = false,
    dashboardViewType,
    uploadState,
    shrinkMeasurementKey,
    shrinkMode = 'none',
    collapsedTextLines,
    preserveTagsWhenShrunk = false,
    annotationHydrationState,
    widthMeasurementKey,
    heightMeasurementKey,
    fixedCollapsedHeight,
    forceShrinkable = false,
    maxExpandedHeight,
    onFrameElementChange,
    onResultCardHeightMayChange,
    disableClickToExpand = false,
    forceExpanded = false,
    footerHeader,
    footerActions,
    stickyMetadataFooter = false,
    footerOverride,
    forceOverlayMetadataFooter = false,
    shouldRenderDatePillInMetadataFooterForList = false,
    wrapListContentColumn = true,
    usesNestedRowMediaSlots = false,
    customMobileActionItems,
    isSharedSearchMode = false,
    contentHeader,
    suppressAnnotationAuthorHeader = false,
    hideMetadataFooter = false,
    alignContentToStart = false,
    useOverlayCollapseControl = false,
    disableExpandControls = false,
    gateQuotedTweetExpansion = false,
    reserveFixedCollapsedHeight = false,
    isAnnotationEditing,
    frameless = false,
    annotationPreviewShrinkMetadata,
    pretextTextBody,
    precalculatedShrinkable,
}: ResultCardResolvedProps & { observedState: ResultCardObservedState }) => {
    const { isObsidianHostedDashboard } = useObsidianCapabilities()
    const selectionActionContentId = selectionContentId ?? entity.id
    const context = providedContext
    const services = passedServices ?? context?.services
    const effectiveDisableActions =
        suppressActionControls ||
        (disableActions &&
            (entity.type !== 'annotation' || isAnnotationEditing === true))
    const hasMedia = media != null
    const resolvedShrinkMode: ResultCardShrinkMode =
        fixedCollapsedHeight != null ? 'fixed-card' : shrinkMode
    const resolvedCollapsedTextLines =
        collapsedTextLines ??
        (hasMedia
            ? SHRUNK_TEXT_LINES_WITH_MEDIA
            : SHRUNK_TEXT_LINES_WITHOUT_MEDIA)
    // The shrink state that the data and the card width decide before the
    // first render; null when the card measures its DOM after mount. A card
    // without a shrink mode measures its whole text section: its content type
    // says `never-clamped` only when it renders none.
    const resolvedPrecalculatedShrinkable =
        precalculatedShrinkable ??
        (pretextTextBody == null ||
        (resolvedShrinkMode !== 'text-body' &&
            (resolvedShrinkMode !== 'none' ||
                pretextTextBody.kind !== 'never-clamped'))
            ? null
            : gateQuotedTweetExpansion ||
              getPrecalculatedTextBodyShrink({
                  textBody: pretextTextBody,
                  cardWidthPx: widthMeasurementKey,
                  collapsedLineCount: resolvedCollapsedTextLines,
                  extraInsetPx:
                      viewMode === 'list' ? getListRowTextInsetPx(hasMedia) : 0,
              }))
    const deviceInfo = passedDeviceInfo ?? observedState.deviceInfo
    const hasShadowRoot = passedHasShadowRoot ?? shadowRoot != null
    const isTouchDevice = deviceInfo?.isTouchDevice === true
    const shouldForceMobileActionSheet =
        deviceInfo?.presentation === 'touch' ||
        deviceInfo?.isMobilePreview === true ||
        shouldForceMobileActionSheetForCurrentWindow()
    const shouldUseDashboardTouchInteractions =
        isTouchDevice && dashboardViewType != null
    const hasDashboardActionSheet =
        shouldForceMobileActionSheet || shouldUseDashboardTouchInteractions
    const shouldOpenDashboardActionSheetOnCardClick =
        hasDashboardActionSheet &&
        !(
            shouldUseDashboardTouchInteractions &&
            deviceInfo?.shouldUseHoverInteractions === true &&
            !shouldForceMobileActionSheet
        )
    const shouldRenderTagPickerAsBottomSheet =
        shouldUseDashboardTouchInteractions &&
        dashboardViewType === 'mobilePhone' &&
        !shouldForceMobileActionSheet
    const hasFullscreenTagPicker =
        shouldForceMobileActionSheet || shouldRenderTagPickerAsBottomSheet
    const usesTouchTagPickerOverlay =
        hasFullscreenTagPicker ||
        (shouldUseDashboardTouchInteractions &&
            dashboardViewType === 'mobileTablet')
    const rawContentEntitiesById =
        passedContentEntitiesById ?? observedState.contentEntities
    const deps: ResultCardLogicDependencies = {
        entity,
        media,
        rawContentEntitiesById,
        addContentEntitiesToCache,
        precalculatedShrinkable: resolvedPrecalculatedShrinkable,
        initialShrinkMeasurement: {
            shrinkMode: resolvedShrinkMode,
            measurementKey: shrinkMeasurementKey,
            hasNestedMediaExpansion: gateQuotedTweetExpansion,
        },
        clipboardService: services?.clipboard,
        runtimeConfig: services?.runtimeConfig,
        chatgptComposer: bgModules?.chatgptComposer,
        disableExpandControls,
        gateQuotedTweetExpansion,
        forceExpanded,
        resultActions,
        index,
        selectionActionContentId,
        effectiveDisableActions,
        isSelected,
        usesTouchOverlays: hasDashboardActionSheet || usesTouchTagPickerOverlay,
        errorHandling: bgModules?.errorHandling,
        showComposerError: (message) =>
            emitEvent?.({
                type: 'showError',
                errorCategory: 'red',
                message,
            }),
        flushSync,
    }
    const logicInputs2: ConstructorParameters<
        typeof ResultCardShellLogic
    >[0]['initialInputs'] = deps
    const { logic, state } = useLogic({
        LogicClass: ResultCardShellLogic,
        deps: {},
        inputs: logicInputs2,
    })
    const {
        setActionMenuTriggerElement,
        actionMenuHandle,
        armActionMenu,
        openActionMenu,
        handleActionMenuTriggerClick,
    } = logic
    const { hoverControls } = logic.plugins
    const resultCardGlobalLogic = context?.globalLogic ?? passedGlobalLogic
    const settingsLogic = resultCardGlobalLogic?.plugins.settings
    const isObsidianHostedSurface = isObsidianHostedDashboard(
        getCurrentLocationSearch(),
    )
    const resultTemplateSettings = observedState.resultTemplates ?? {}
    const loadedContentEntitiesById = state.loadedContentEntitiesById
    const contentEntitiesById = (() => ({
        ...rawContentEntitiesById,
        ...loadedContentEntitiesById,
    }))()
    const referencesByContentEntityId =
        passedReferencesByContentEntityId ??
        observedState.referencesByContentEntityId ??
        {}
    const currentUserId = passedCurrentUserId ?? observedState.currentUserId
    const includeBottomSafeArea = shouldIncludeBottomSystemSafeArea(deviceInfo)
    const mobileActionSheetStyle: CSSProperties &
        Record<'--memex-mobile-action-sheet-bottom-safe-area', string> = {
        '--memex-mobile-action-sheet-bottom-safe-area': includeBottomSafeArea
            ? 'env(safe-area-inset-bottom, 0px)'
            : '0px',
    }
    const mobileActionSheetPortalContainer =
        shadowRoot ?? (typeof document !== 'undefined' ? document.body : null)
    const cachedResultEntity = resolveEntityFromCache(
        contentEntitiesById,
        entity.id,
    )
    const annotationSizingEntity =
        entity.type === 'annotation' &&
        cachedResultEntity?.type === 'annotation'
            ? (cachedResultEntity as AnnotationEntity)
            : (entity as AnnotationEntity)
    const canonicalResultContentId =
        getCanonicalContentEntityId(cachedResultEntity ?? entity) ?? entity.id
    const autoTaggingProcessing =
        observedState.contentProcessingByEntityId?.[canonicalResultContentId] ??
        observedState.contentProcessingByEntityId?.[entity.id]
    const hasActiveLibraryAutoTaggingRules = Object.values(
        observedState.autoTaggingRulesById ?? {},
    ).some((rule) => rule.enabled)
    const isAutoTagging =
        hasActiveLibraryAutoTaggingRules &&
        autoTaggingProcessing?.overallStatus !== 'failed' &&
        (autoTaggingProcessing?.autoTaggingStatus === 'pending' ||
            autoTaggingProcessing?.autoTaggingStatus === 'running')
    const hasAutoTaggingFailure =
        hasActiveLibraryAutoTaggingRules &&
        autoTaggingProcessing?.autoTaggingStatus === 'failed'
    const actionTargetContentId =
        entity.type === 'annotation' ? entity.id : canonicalResultContentId
    const tagPickerContentId = actionTargetContentId
    const isForeignAnnotation =
        entity.type === 'annotation' &&
        currentUserId != null &&
        entity.user_id !== currentUserId
    const legacyForeignAnnotationAuthor =
        isForeignAnnotation && entity.user_id != null
            ? buildPublicProfileFallbackFromUserRecord({
                  userId: entity.user_id,
                  value: observedState.usersById?.[entity.user_id],
              })
            : null
    const foreignAnnotationAuthorName =
        legacyForeignAnnotationAuthor?.name?.trim() || 'Anonymous User'
    const annotationAuthorHeader =
        !suppressAnnotationAuthorHeader &&
        isForeignAnnotation &&
        entity.user_id != null ? (
            <AnnotationAuthorIdentity
                userId={entity.user_id}
                profileLogic={resultCardGlobalLogic}
                fallbackName={foreignAnnotationAuthorName}
                bgModules={bgModules}
                runtimeConfig={services?.runtimeConfig}
            />
        ) : undefined
    const canSaveForeignAnnotation =
        isForeignAnnotation && resultActions?.saveAnnotationToLibrary != null
    const canChangeAnnotationPrivacy =
        entity.type === 'annotation' &&
        currentUserId != null &&
        entity.user_id === currentUserId &&
        resultActions?.setNotePrivate != null
    const isForeignAnnotationSaved =
        typeof (
            entity as AnnotationEntity & {
                userLibraryId?: unknown
            }
        ).userLibraryId === 'string'
    const notesReferenceCacheKey = canonicalResultContentId
    const cachedResultTagIds = cachedResultEntity?.tag_ids
    const entityResultTagIds = entity.tag_ids
    const resultTagIds =
        cachedResultTagIds != null && cachedResultTagIds.length > 0
            ? cachedResultTagIds
            : entityResultTagIds != null && entityResultTagIds.length > 0
              ? entityResultTagIds
              : (entityResultTagIds ?? [])
    const tagsState = useLogicState(
        passedTagEntitiesById == null
            ? (resultCardGlobalLogic?.plugins.tags ?? emptyResultTagStore)
            : emptyResultTagStore,
    )
    const tagEntitiesById: Record<string, TagEntity> = {}
    for (const tagId of state.isTemplateEditorOpen
        ? new Set([...resultTagIds, ...(entityResultTagIds ?? [])])
        : []) {
        const tag = (passedTagEntitiesById ?? tagsState.tagEntities)[tagId]
        if (tag != null) {
            tagEntitiesById[tagId] = tag
        }
    }
    const annotationInlineReferenceIds =
        entity.type === 'annotation'
            ? getContentEntityReferenceIds(
                  referencesByContentEntityId[entity.id]?.contentEntityIds,
              )
            : []
    const hasAnnotationInlineReferences =
        annotationInlineReferenceIds.length > 0
    const hasAnnotationHighlightNotePreview =
        entity.type === 'annotation' &&
        getAnnotationHighlightNotePreviewContent({
            annotationContent: annotationSizingEntity.content,
            contentEntitiesById,
            relatedContentIds: annotationInlineReferenceIds,
        }) != null
    const hasFixedAnnotationInlineReferences =
        hasAnnotationInlineReferences && !hasAnnotationHighlightNotePreview
    const hasUnresolvedAnnotationInlineReferences =
        entity.type === 'annotation' &&
        annotationInlineReferenceIds.some(
            (referenceId) =>
                resolveEntityFromCache(contentEntitiesById, referenceId) ==
                null,
        )
    const shouldWaitForAnnotationInlineReferences =
        entity.type === 'annotation' &&
        hasAnnotationInlineReferences &&
        hasUnresolvedAnnotationInlineReferences
    const resolvedAnnotationPreviewShrinkMetadata =
        entity.type === 'annotation'
            ? annotationPreviewShrinkMetadata
            : undefined
    const hasAnnotationPreviewShrinkMetadata =
        resolvedAnnotationPreviewShrinkMetadata != null
    const isAnnotationPreviewShrinkable =
        resolvedAnnotationPreviewShrinkMetadata?.isShrinkable === true
    const hasAnnotationReferencePreview =
        hasFixedAnnotationInlineReferences ||
        shouldWaitForAnnotationInlineReferences
    const isCardExpanded = forceExpanded || state.isCardExpanded
    const isShrinkMeasurementPending =
        hasAnnotationPreviewShrinkMetadata ||
        resolvedPrecalculatedShrinkable != null
            ? false
            : state.isShrinkMeasurementPending
    const isShrinkable =
        isAnnotationPreviewShrinkable ||
        (resolvedPrecalculatedShrinkable ?? state.isShrinkable) ||
        forceShrinkable
    const isCompact = !isCardExpanded && isShrinkable
    const isPreviewCollapsed =
        !isCardExpanded && (isShrinkMeasurementPending || isShrinkable)
    const shouldUsePendingPdfCollapsedLayout =
        entity.type === 'pdf' &&
        resolvedShrinkMode === 'text-body' &&
        !isCardExpanded &&
        isShrinkMeasurementPending
    const isTextBodyClamped =
        (resolvedShrinkMode === 'text-body' ||
            (resolvedShrinkMode === 'annotation-preview' &&
                !hasAnnotationReferencePreview)) &&
        !isCardExpanded &&
        (isShrinkMeasurementPending || isShrinkable)
    const isExpansionInteractive = isCompact && !disableExpandControls
    const pendingMeasurementCollapsedHeight =
        resolvedShrinkMode === 'fixed-card' &&
        !isCardExpanded &&
        isShrinkMeasurementPending
            ? (fixedCollapsedHeight ??
              ANNOTATION_RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX)
            : undefined
    const annotationCollapsedHeight =
        resolvedShrinkMode === 'fixed-card' &&
        entity.type === 'annotation' &&
        !isCardExpanded &&
        isShrinkable
            ? ANNOTATION_RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX
            : undefined
    const annotationPreviewCollapsedHeight =
        resolvedShrinkMode === 'annotation-preview' &&
        entity.type === 'annotation' &&
        !hasAnnotationPreviewShrinkMetadata &&
        !isCardExpanded &&
        (isShrinkMeasurementPending || isShrinkable)
            ? ANNOTATION_REFERENCE_PREVIEW_HEIGHT_PX
            : undefined
    const effectiveFixedCollapsedHeight =
        fixedCollapsedHeight ??
        pendingMeasurementCollapsedHeight ??
        annotationPreviewCollapsedHeight ??
        annotationCollapsedHeight
    const shouldUseFixedCollapsedHeight =
        !isCardExpanded &&
        effectiveFixedCollapsedHeight != null &&
        (isShrinkMeasurementPending ||
            isShrinkable ||
            reserveFixedCollapsedHeight)
    const shouldAnchorMediaToBottom =
        shouldUseFixedCollapsedHeight && hasMedia && useOverlayCollapseControl
    const shouldOverlayTagsOnMedia =
        (hasMedia || forceOverlayMetadataFooter) && !isCardExpanded
    const hasNestedMediaExpansion = gateQuotedTweetExpansion
    const shrinkMeasurementParams = {
        resolvedShrinkMode,
        fixedCollapsedHeight,
        hasNestedMediaExpansion,
        shrinkMeasurementKey,
        hasAnnotationPreviewShrinkMetadata,
        hasAnnotationReferencePreview,
        hasAnnotationHighlightNotePreview,
        hasMedia,
    }
    const measureCurrentShrinkability = () =>
        logic.measureCurrentShrinkability(shrinkMeasurementParams)
    const handleShrinkMeasurementPending = () =>
        logic.handleShrinkMeasurementPending(shrinkMeasurementParams)
    // Effect: shared shrink-measurement cache, filled before paint. RX-08
    useLayoutEffect(() => {
        if (!isAnnotationPreviewShrinkable) {
            return
        }
        logic.applySynchronousShrinkMeasurement({
            isShrinkable: true,
            measurementKey: shrinkMeasurementKey,
        })
    }, [logic, isAnnotationPreviewShrinkable, shrinkMeasurementKey])
    const showSelectionBorder = false
    const shouldRenderMediaBeforeChildren = entity.type === 'image'
    const shouldUseSocialMediaTopSpacing =
        entity.type === 'twitter'
            ? estimateTweetTextLineCount(
                  getTweetDisplayText(entity as TweetContentEntity),
              ) > resolvedCollapsedTextLines
            : entity.type === 'reddit' ||
              entity.type === 'facebook' ||
              entity.type === 'instagram' ||
              entity.type === 'tiktok' ||
              entity.type === 'linkedin'
    const canShowNotesAction = !(
        displayContext === 'dashboard' && entity.type === 'chatThread'
    )
    const canUseNamedEntityIndexing = useFeatureFlag(
        NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
    )
    const canEditAnnotation = entity.type === 'annotation' && onEdit != null
    // Notes and chats have no page of their own to annotate, and the reader cannot show images.
    const canShowAnnotateAction =
        resultActions?.annotateResult != null &&
        entity.isFake !== true &&
        entity.type !== 'annotation' &&
        entity.type !== 'chatThread' &&
        entity.type !== 'image'
    const canShowDesktopNotesAction =
        canShowNotesAction && !hasDashboardActionSheet
    const canShowAssociatedEntitiesAction =
        canShowDesktopNotesAction && canUseNamedEntityIndexing
    const shouldUseUnsavedActionMenu =
        entity.unsaved === true && displayContext === 'dashboard'
    const notesAction = {
        entityType: entity.type,
        isPrivate: entity.type === 'annotation' && entity.private === true,
        isUnsaved: shouldUseUnsavedActionMenu,
    }
    // The note presence reaches only these parts, so a change does not render the card.
    const notesActionIcon = (
        <ResultCardNotesActionIcon {...notesAction} size="20px" />
    )
    const pendingPdfImport = (entity as SearchResultEntity).pendingPdfImport
    const persistedPdfIngestionStatus = getPdfIngestionStatus(entity)
    const resolvedPdfIngestionStatus: PdfIngestionStatus | undefined =
        pendingPdfImport?.status === 'failed'
            ? 'failed'
            : pendingPdfImport?.status === 'uploading'
              ? 'pending'
              : persistedPdfIngestionStatus
    const isPdfUploading =
        entity.type === 'pdf' && pendingPdfImport?.status === 'uploading'
    const isPdfIndexing =
        entity.type === 'pdf' &&
        isPdfIndexingStatusInProgress(resolvedPdfIngestionStatus)
    const isPdfIngestionFailed =
        entity.type === 'pdf' && resolvedPdfIngestionStatus === 'failed'
    const shouldDisablePdfReferenceActions =
        entity.type === 'pdf' && !isPdfUploading && isPdfIndexing
    const getActionTags = () =>
        passedTagEntitiesById ??
        resultCardGlobalLogic?.plugins.tags.state.tagEntities ??
        {}
    const getActionReferences = () => ({
        contentEntitiesById:
            entity.hasStreamedBrowseDetails && contentEntityResolver != null
                ? contentEntityResolver.getContentEntitiesById()
                : contentEntitiesById,
        referencesByContentEntityId:
            entity.hasStreamedBrowseDetails && contentEntityResolver != null
                ? contentEntityResolver.getReferencesByContentEntityId()
                : referencesByContentEntityId,
    })
    const getTransferInput = () => ({
        userId: currentUserId,
        tagEntitiesById: getActionTags(),
        ...getActionReferences(),
        resultTemplateSettings,
    })
    const resultTemplateContentType = isResultTemplateContentType(entity.type)
        ? entity.type
        : null
    const resultTemplateSetting =
        resultTemplateContentType != null
            ? getResultTemplateSetting(
                  resultTemplateSettings,
                  resultTemplateContentType,
              )
            : null
    const hasCustomResultTemplate =
        resultTemplateSetting?.mode === 'custom' &&
        resultTemplateSetting.template.trim().length > 0
    const getCopyActionContext = () => ({
        services,
        bgModules,
        globalLogic: resultCardGlobalLogic,
        ...getActionReferences(),
        tagEntitiesById: getActionTags(),
        currentUserId,
        notesReferenceCacheKey,
        isObsidianHostedSurface,
        resultTemplateSettings,
        resultTemplateContentType,
        addContentEntitiesToCache,
        getCopyText,
        onCopy,
    })
    const handleCopyAction = (event?: MouseEvent) =>
        logic.handleCopyAction(event, getCopyActionContext())
    const saveResultTemplate = (templates: ResultTemplateSettings) =>
        logic.saveResultTemplate(settingsLogic, templates)
    const copyActionLabel = shouldUseUnsavedActionMenu
        ? 'Copy'
        : isObsidianHostedSurface
          ? 'Copy for Obsidian'
          : hasCustomResultTemplate
            ? 'Copy result'
            : entity.type === 'annotation'
              ? 'Copy annotation'
              : 'Copy URL'
    const isCopying = state.copyState === 'running'
    const isAddingToChatGpt = state.addToChatGptState === 'running'
    const mobileCopyActionLabel = isCopying
        ? 'Copying...'
        : state.hasCopyFeedback
          ? 'Copied'
          : copyActionLabel
    const shouldKeepMobileSheetOpenForCopy = entity.type === 'image'
    const shareUrl = getEntityShareUrl({
        entity,
        runtimeConfig: services?.runtimeConfig,
        userId: currentUserId,
        getParentEntity: (id) =>
            contentEntitiesById[id] as ContentEntity | undefined,
        getRelatedContentIds: (id) =>
            getContentEntityReferenceIds(
                referencesByContentEntityId[id]?.contentEntityIds,
            ),
    })
    const youtubeTranscriptVideoId =
        entity.type === 'youtube' || entity.type === 'youtubeShorts'
            ? (getYoutubeVideoId(entity as YoutubeContentEntity) ??
              (entity as YoutubeContentEntity).external_id ??
              entity.id)
            : null
    const canShowYoutubeTranscriptAction = youtubeTranscriptVideoId != null
    const cardAccessibleName =
        'title' in entity &&
        typeof entity.title === 'string' &&
        entity.title.trim().length > 0
            ? entity.title
            : undefined
    const actionMenuAriaLabel = cardAccessibleName
        ? `Actions for ${cardAccessibleName}`
        : 'Actions'
    const openYoutubeTranscript = (event?: MouseEvent | PointerEvent) =>
        logic.openYoutubeTranscript(event, {
            videoId: youtubeTranscriptVideoId,
            shareUrl,
            emitEvent,
            events: context?.events,
        })
    const nativeOpenTarget = getNativeOpenTarget({
        entity,
        platform: getMobilePlatformFromCurrentWindow(),
    })
    const openExternallyFromMobileSheet = (event: MouseEvent) =>
        logic.openExternallyFromMobileSheet(event, shareUrl)
    const viewerUrl = getViewerUrlForResultCardContentId(
        canonicalResultContentId,
    )
    const youtubeMobileOpenUrl =
        (entity.type === 'youtube' || entity.type === 'youtubeShorts') &&
        youtubeTranscriptVideoId != null
            ? `https://www.youtube.com/watch?v=${encodeURIComponent(youtubeTranscriptVideoId)}`
            : null
    const openPrimaryFromMobileSheet = (event: MouseEvent) => {
        const annotationTarget = resolveAnnotationMobileMemexOpenTarget({
            entity,
            getActionReferences,
            currentUserId,
            runtimeConfig: services!.runtimeConfig,
        })
        logic.openPrimaryFromMobileSheet(event, {
            primaryMobileMemexOpenUrl:
                annotationTarget?.url ??
                getPrimaryMobileMemexOpenUrl({
                    entity,
                    shareUrl: youtubeMobileOpenUrl ?? shareUrl,
                    viewerUrl,
                }),
            webOpenUrl:
                entity.type === 'chatThread'
                    ? getAiChatUrlForResultCardThread(entity.id)
                    : viewerUrl,
            shareUrl,
            youtubeMobileOpenUrl,
            annotationMobileMemexSavedUrl: annotationTarget?.savedUrl,
            annotationMobileMemexSelectorId: annotationTarget?.selectorId,
        })
    }
    const shouldEnableDoubleClick =
        uiContext === 'notes' || entity.type === 'annotation'
    const searchResultDateFormat = passedSearchResultDateFormat
    const pdfProgressPill =
        isPdfUploading || shouldDisablePdfReferenceActions ? (
            <Badge
                render={createElement('div')}
                className={cn(
                    'shrink-0',
                    undefined,
                    'cursor-default',
                    '',
                    undefined,
                    undefined,
                )}
            >
                <Spinner className="size-3" />
                {isPdfUploading ? 'Uploading' : 'Indexing'}
            </Badge>
        ) : null
    const shouldInstallUnderlyingClickSuppressor =
        hasDashboardActionSheet &&
        (state.isMobileActionSheetOpen || state.isSuppressingUnderlyingClick)
    // Effect: document "click" listener that swallows the click under the mobile action sheet while it is open.
    useEffect(() => {
        if (!shouldInstallUnderlyingClickSuppressor) {
            return
        }
        document.addEventListener('click', logic.suppressUnderlyingClick, true)
        return () => {
            document.removeEventListener(
                'click',
                logic.suppressUnderlyingClick,
                true,
            )
        }
    }, [logic, shouldInstallUnderlyingClickSuppressor])
    // Effect: measures whether the annotation preview DOM overflows its collapsed height, before paint.
    useLayoutEffect(() => {
        if (resolvedShrinkMode !== 'annotation-preview') {
            return
        }
        if (hasAnnotationPreviewShrinkMetadata) {
            return
        }
        if (shouldWaitForAnnotationInlineReferences) {
            logic.markShrinkMeasurementPending()
            return
        }
        if (hasFixedAnnotationInlineReferences) {
            logic.prepareShrinkMeasurement(shrinkMeasurementKey)
            return
        }
        if (!logic.prepareShrinkMeasurement(shrinkMeasurementKey)) {
            return
        }
        logic.measureAnnotationPreviewShrinkability({
            hasInlineReferences: hasAnnotationReferencePreview,
            usesSplitPreview: hasAnnotationHighlightNotePreview,
            collapsedHeight: ANNOTATION_REFERENCE_PREVIEW_HEIGHT_PX,
            measurementKey: shrinkMeasurementKey,
        })
    }, [
        logic,
        shrinkMeasurementKey,
        resolvedShrinkMode,
        hasFixedAnnotationInlineReferences,
        hasAnnotationReferencePreview,
        hasAnnotationHighlightNotePreview,
        shouldWaitForAnnotationInlineReferences,
        hasAnnotationPreviewShrinkMetadata,
    ])
    // Effect: post-paint DOM measurement of whether the card body overflows its collapsed height.
    useEffect(() => {
        if (
            resolvedShrinkMode === 'fixed-card' ||
            resolvedShrinkMode === 'annotation-preview' ||
            resolvedPrecalculatedShrinkable != null
        ) {
            return
        }
        if (!logic.prepareShrinkMeasurement(shrinkMeasurementKey)) {
            return
        }
        return schedulePostPaintShrinkMeasurement(() => {
            if (resolvedShrinkMode === 'text-body') {
                logic.measureTextBodyShrinkability({
                    hasNestedMediaExpansion,
                    measurementKey: shrinkMeasurementKey,
                })
                return
            }
            logic.measureShrinkability({
                entityType: entity.type,
                hasMedia,
                hasNestedMediaExpansion,
                measurementKey: shrinkMeasurementKey,
            })
        })
    }, [
        logic,
        shrinkMeasurementKey,
        entity.type,
        hasMedia,
        hasNestedMediaExpansion,
        resolvedPrecalculatedShrinkable,
        resolvedShrinkMode,
    ])
    // Effect: post-paint DOM measurement against the fixed collapsed height.
    useEffect(() => {
        if (
            fixedCollapsedHeight == null ||
            resolvedPrecalculatedShrinkable != null
        ) {
            return
        }
        return schedulePostPaintShrinkMeasurement(() => {
            logic.measureFixedShrinkability({
                collapsedHeight: fixedCollapsedHeight,
            })
        })
    }, [logic, fixedCollapsedHeight, resolvedPrecalculatedShrinkable])
    // Effect: post-paint DOM measurement of the annotation card's natural height.
    useEffect(() => {
        if (
            resolvedShrinkMode !== 'annotation-preview' ||
            entity.type !== 'annotation' ||
            hasAnnotationPreviewShrinkMetadata ||
            isCardExpanded ||
            isShrinkMeasurementPending ||
            isShrinkable
        ) {
            return
        }
        return schedulePostPaintShrinkMeasurement(() => {
            logic.settleNaturalCardHeight(state.naturalCardHeight)
        })
    }, [
        logic,
        resolvedShrinkMode,
        entity.type,
        hasAnnotationPreviewShrinkMetadata,
        isCardExpanded,
        isShrinkMeasurementPending,
        isShrinkable,
        state.naturalCardHeight,
    ])
    // Effect: resolves which DOM element anchors the tag picker after the tag pills render.
    useLayoutEffect(() => {
        logic.updateResolvedTagPickerTarget(
            state.isTagPickerOpen,
            state.tagPickerAnchor,
        )
    }, [logic, state.isTagPickerOpen, state.tagPickerAnchor])
    const {
        publishedAt,
        shouldUsePublishedDate,
        dateValue: searchResultDateValue,
    } = resolveSearchResultDateValue(
        entity as SearchResultEntity & { published_at?: unknown },
    )
    const formattedSearchResultDate = formatSearchResultDate(
        searchResultDateValue,
        searchResultDateFormat,
    )
    const isEditingAnnotation =
        isAnnotationEditing === true && entity.type === 'annotation'
    // An annotation being edited shows only its editor, which fills the card.
    const shouldRenderDatePill = entity.unsaved !== true && !isEditingAnnotation
    const shortcutActions =
        observedState.shortcutActions ?? SETTINGS_CONFIG.shortcuts.actions
    const getConfiguredActionHotkey = (actionId: ShortcutActionId) =>
        getConfiguredResultCardActionHotkey(shortcutActions, actionId)
    type ResultCardMenuItem = {
        id: string
        label: string
        icon?: IconSource
        iconComponent?: ReactNode
        hotkeys?: string[]
        isDisabled?: boolean
        title?: string
        variant?: ListMenuItem['variant']
        secondaryAction?: ListMenuItem['secondaryAction']
        onHotkey?: () => void | Promise<void>
        onClick: (event: MouseEvent<HTMLElement>) => void
    }
    const runSelectAction = (event?: MouseEvent) => logic.runSelectAction(event)
    const handleSelectShortcutPointerDown =
        logic.handleSelectShortcutPointerDown
    const handleSelectShortcutClick = logic.handleSelectShortcutClick
    const handleResultCardPointerEnter = () => {
        logic.setResultCardHovered(true)
    }
    const handleResultCardPointerLeave = () => {
        logic.setResultCardHovered(false)
        logic.setDidRunKeyboardHoverSelectAction(false)
    }
    const handleResultCardMouseEnter = logic.handleResultCardMouseEnter
    // Effect: document key and window blur listeners for the hold-B hover-select shortcut.
    useEffect(() => {
        document.addEventListener('keydown', logic.handleHoverSelectKeyDown)
        document.addEventListener('keyup', logic.handleHoverSelectKeyUp)
        window.addEventListener('blur', logic.resetKeyboardHoverSelectShortcut)
        return () => {
            document.removeEventListener(
                'keydown',
                logic.handleHoverSelectKeyDown,
            )
            document.removeEventListener('keyup', logic.handleHoverSelectKeyUp)
            window.removeEventListener(
                'blur',
                logic.resetKeyboardHoverSelectShortcut,
            )
        }
    }, [logic])
    const runSaveAction = () =>
        logic.runSaveAction({
            shouldUseUnsavedActionMenu,
            canSaveForeignAnnotation,
            isForeignAnnotationSaved,
            canonicalResultContentId,
        })
    const runNotesAction = () => {
        logic.openNotes({
            entityId: notesReferenceCacheKey,
            showNotes: resultActions?.showNotes,
        })
    }
    const runOpenAction = () => {
        resultActions?.openResult?.(entity)
    }
    const runAnnotateAction = () => {
        void resultActions?.annotateResult?.(entity)
    }
    const runAssociatedEntitiesAction = () => {
        logic.openNotes({
            entityId: notesReferenceCacheKey,
            showNotes: resultActions?.showNotes,
            initialSidebarSection: 'namedEntities',
        })
    }
    const handleNotesShortcutPointerDown = (
        event: PointerEvent<HTMLButtonElement>,
    ) => logic.handleNotesShortcutPointerDown(event, notesReferenceCacheKey)
    const handleNotesShortcutClick = (event: MouseEvent<HTMLButtonElement>) =>
        logic.handleNotesShortcutClick(event, notesReferenceCacheKey)
    const runAddToAiAction = () => {
        if (shouldDisablePdfReferenceActions) {
            return
        }
        logic.addToAiChat({
            entityId: actionTargetContentId,
            addSearchResultToAi: resultActions?.addSearchResultToAi,
        })
    }
    const runAddToChatGptAction = () => {
        void logic.addToChatGpt({
            title: getEntityShareTitle(entity) || 'Memex item',
            transferInput: getTransferInput(),
        })
    }
    const runTranscriptAction = () => {
        openYoutubeTranscript()
    }
    const runCopyAction = (event?: MouseEvent) => {
        void handleCopyAction(event)
    }
    const runCopyEmbeddedNoteLinkAction = () => {
        void onCopyEmbedLink?.()
    }
    const runPrivacyAction = () => {
        if (entity.type !== 'annotation' || !canChangeAnnotationPrivacy) {
            return
        }
        void resultActions?.setNotePrivate?.(
            actionTargetContentId,
            entity.private !== true,
        )
    }
    const runDeleteAction = () => {
        onDelete?.()
    }
    const runEditAction = () => {
        onEdit?.()
    }
    const resultCardActionMenuItemCandidates: Array<ResultCardMenuItem | null> =
        [
            resultActions?.openResult != null && entity.isFake !== true
                ? {
                      id: 'open',
                      label: 'Open',
                      icon: ExternalLinkIcon,
                      // On a note, "Edit" has this key.
                      hotkeys: canEditAnnotation ? undefined : ['Enter'],
                      // With the menu closed, the search handles Enter on the selected card.
                      onHotkey: state.isActionMenuOpen
                          ? runOpenAction
                          : undefined,
                      onClick: (event) => {
                          event.stopPropagation()
                          logic.closeActionMenu()
                          runOpenAction()
                      },
                  }
                : null,
            state.canAddToChatGpt
                ? {
                      id: 'add-to-chatgpt',
                      label: isAddingToChatGpt
                          ? 'Adding to ChatGPT…'
                          : 'Add to ChatGPT',
                      icon: 'appChatgpt',
                      hotkeys: ['A'],
                      onHotkey: runAddToChatGptAction,
                      isDisabled: isAddingToChatGpt,
                      onClick: (event) => {
                          event.stopPropagation()
                          logic.closeActionMenu()
                          runAddToChatGptAction()
                      },
                  }
                : null,
            shouldUseUnsavedActionMenu
                ? {
                      id: 'save',
                      label: 'Save',
                      icon: HeartIcon,
                      hotkeys: getConfiguredActionHotkey('savePage'),
                      onHotkey: runSaveAction,
                      onClick: (event) => {
                          event.stopPropagation()
                          logic.closeActionMenu()
                          runSaveAction()
                      },
                  }
                : canSaveForeignAnnotation
                  ? {
                        id: 'save',
                        label: isForeignAnnotationSaved ? 'Saved' : 'Save',
                        icon: HeartIcon,
                        iconComponent: isForeignAnnotationSaved ? (
                            <HeartIcon
                                className="shrink-0"
                                fill="currentColor"
                            />
                        ) : undefined,
                        isDisabled: isForeignAnnotationSaved,
                        hotkeys: getConfiguredActionHotkey('savePage'),
                        onHotkey: runSaveAction,
                        onClick: (event) => {
                            event.stopPropagation()
                            logic.closeActionMenu()
                            runSaveAction()
                        },
                    }
                  : null,
            resultActions?.toggleSelection != null
                ? {
                      id: 'select',
                      label: isMultiSelected ? 'Selected' : 'Select',
                      icon: isMultiSelected ? CheckIcon : PlusIcon,
                      hotkeys: ['B'],
                      onClick: (event) => {
                          event.stopPropagation()
                          logic.closeActionMenu()
                          runSelectAction()
                      },
                  }
                : null,
            canShowAnnotateAction
                ? {
                      id: 'annotate',
                      label: 'Annotate',
                      icon: HighlighterIcon,
                      // In ChatGPT, "Add to ChatGPT" has this key.
                      hotkeys: state.canAddToChatGpt ? undefined : ['A'],
                      onHotkey: runAnnotateAction,
                      onClick: (event) => {
                          event.stopPropagation()
                          logic.closeActionMenu()
                          runAnnotateAction()
                      },
                  }
                : null,
            canShowNotesAction
                ? {
                      id: 'notes',
                      label: 'Show Notes',
                      iconComponent: (
                          <ResultCardNotesActionIcon {...notesAction} />
                      ),
                      hotkeys: getConfiguredActionHotkey('showNotes'),
                      onHotkey: runNotesAction,
                      onClick: (event) => {
                          event.stopPropagation()
                          logic.closeActionMenu()
                          runNotesAction()
                      },
                  }
                : null,
            canShowAssociatedEntitiesAction
                ? {
                      id: 'associated-entities',
                      label: 'Show Entities',
                      icon: GlobeIcon,
                      hotkeys: ['E'],
                      onHotkey: runAssociatedEntitiesAction,
                      onClick: (event) => {
                          event.stopPropagation()
                          logic.closeActionMenu()
                          runAssociatedEntitiesAction()
                      },
                  }
                : null,
            canEditAnnotation
                ? {
                      id: 'edit',
                      label: 'Edit',
                      icon: SquarePenIcon,
                      hotkeys: ['Enter'],
                      onHotkey: runEditAction,
                      onClick: (event) => {
                          event.stopPropagation()
                          logic.closeActionMenu()
                          runEditAction()
                      },
                  }
                : null,
            {
                id: 'add-to-ai',
                label: 'Add to AI',
                icon: BotIcon,
                hotkeys: getConfiguredActionHotkey('askAi'),
                isDisabled: shouldDisablePdfReferenceActions,
                title: shouldDisablePdfReferenceActions
                    ? "Can't be added to Ask while indexing is ongoing"
                    : undefined,
                onHotkey: runAddToAiAction,
                onClick: (event) => {
                    event.stopPropagation()
                    logic.closeActionMenu()
                    runAddToAiAction()
                },
            },
            {
                id: 'tag',
                label: 'Tag',
                icon: HashIcon,
                hotkeys: getConfiguredActionHotkey('addTag'),
                onHotkey: logic.runTagAction,
                onClick: logic.handleTagMenuClick,
            },
            canShowYoutubeTranscriptAction
                ? {
                      id: 'transcript',
                      label: 'Transcript',
                      icon: AudioLinesIcon,
                      hotkeys: getConfiguredActionHotkey('showTranscript'),
                      onHotkey: runTranscriptAction,
                      onClick: (event) => {
                          event.stopPropagation()
                          logic.closeActionMenu()
                          runTranscriptAction()
                      },
                  }
                : null,
            {
                id: 'copy',
                label: 'Copy',
                icon: state.hasCopyFeedback ? CheckIcon : CopyIcon,
                hotkeys: ['C'],
                secondaryAction:
                    resultTemplateContentType != null
                        ? {
                              ariaLabel: 'Edit copy template',
                              icon: EllipsisIcon,
                              onClick: (event) => {
                                  event.preventDefault()
                                  event.stopPropagation()
                                  logic.openTemplateEditor()
                              },
                          }
                        : undefined,
                onHotkey: runCopyAction,
                onClick: (event) => {
                    event.stopPropagation()
                    logic.closeActionMenu()
                    runCopyAction(event)
                },
            },
            entity.type === 'annotation'
                ? {
                      id: 'share-note',
                      label: 'Share Note',
                      icon: Share2Icon,
                      onClick: (event) => {
                          event.stopPropagation()
                          logic.closeActionMenu()
                          runCopyEmbeddedNoteLinkAction()
                      },
                  }
                : null,
            canChangeAnnotationPrivacy
                ? {
                      id: 'privacy',
                      label:
                          entity.private === true
                              ? 'Share with Others'
                              : 'Make Private',
                      icon:
                          entity.private === true ? UsersIcon : LockKeyholeIcon,
                      onClick: (event) => {
                          event.stopPropagation()
                          logic.closeActionMenu()
                          runPrivacyAction()
                      },
                  }
                : null,
            onDelete != null
                ? {
                      id: 'delete',
                      label: 'Delete',
                      icon: Trash2Icon,
                      variant: 'destructive',
                      hotkeys: ['Backspace'],
                      onHotkey: runDeleteAction,
                      onClick: (event) => {
                          event.stopPropagation()
                          logic.closeActionMenu()
                          runDeleteAction()
                      },
                  }
                : null,
        ]
    const resultCardActionMenuItems = resultCardActionMenuItemCandidates.filter(
        (item): item is ResultCardMenuItem => item != null,
    )
    const resultCardListMenuItems: ListMenuItem[] =
        resultCardActionMenuItems.map((item) => ({
            id: item.id,
            label: item.label,
            icon: item.icon,
            iconComponent: item.iconComponent,
            role: 'menuitem',
            disabled: item.isDisabled,
            title: item.title,
            variant: item.variant,
            hotkeys: item.hotkeys,
            secondaryAction: item.secondaryAction,
            onClick: item.onClick,
        }))
    const shouldHandleResultCardHotkeys =
        !effectiveDisableActions &&
        !hasDashboardActionSheet &&
        (isSelected || state.isActionMenuOpen)
    const { logic: hotkeyLogic } = useLogic({
        LogicClass: ResultCardHotkeyLogic,
        deps: {},
        inputs: {
            items: resultCardActionMenuItems,
            onCloseMenu: logic.closeActionMenu,
        },
    })
    // Effect: document "keydown" listener for the action hotkeys of the selected card.
    useEffect(() => {
        if (!shouldHandleResultCardHotkeys) {
            return
        }
        const { handleActionHotkey } = hotkeyLogic
        document.addEventListener('keydown', handleActionHotkey, true)
        return () => {
            document.removeEventListener('keydown', handleActionHotkey, true)
        }
    }, [hotkeyLogic, shouldHandleResultCardHotkeys])
    const shouldShowPendingImportSkeleton =
        entity.isFake === true &&
        entity.fakeType === 'pending-search-entry' &&
        entity.pendingSearchEntryDisplay === 'placeholder' &&
        entity.pendingSearchEntryLoadState === 'running'
    const isEntitySaving = observedState.isSavingEntity === true
    const isCardSaving = shouldShowPendingImportSkeleton || isEntitySaving
    const isPendingPlaceholderRow =
        entity.isFake === true && entity.fakeType === 'pending-search-entry'
    const { uploadStatusPill, savingStatusPill, datePill } =
        buildResultCardStatusPills({
            uploadState,
            isPdfIngestionFailed,
            pdfFailureMessage: pendingPdfImport?.errorMessage,
            pdfProgressPill,
            isPdfUploading,
            isCardSaving,
            isOverMedia: hasMedia && viewMode !== 'list',
            shouldRenderDatePill,
            shouldUsePublishedDate,
            publishedAt,
            createdAt: entity.created_at,
            tooltip,
            formattedSearchResultDate,
        })
    const renderedTagPills =
        resultTagIds.length > 0 && !hideMetadataFooter ? (
            <ResultCardTagPills
                tagStore={
                    resultCardGlobalLogic?.plugins.tags ?? emptyResultTagStore
                }
                passedTagEntitiesById={passedTagEntitiesById}
                resultTagIds={resultTagIds}
                isBrowseResult={entity.hasStreamedBrowseDetails === true}
                isGrid={viewMode === 'grid'}
                contentId={entity.id}
                effectiveDisableActions={effectiveDisableActions}
                logic={logic}
                resultActions={resultActions}
                hoveringTagId={state.hoveringTagId}
                heightMeasurementKey={heightMeasurementKey}
                onResultCardHeightMayChange={onResultCardHeightMayChange}
                widthMeasurementKey={widthMeasurementKey}
            />
        ) : null
    const autoTaggingPill = isAutoTagging ? (
        <Badge
            role="status"
            aria-live="polite"
            render={createElement('div')}
            className={cn(
                'shrink-0',
                undefined,
                'cursor-default',
                '',
                undefined,
                undefined,
            )}
        >
            <Spinner className="size-3" />
            <span>Auto-tagging</span>
        </Badge>
    ) : hasAutoTaggingFailure ? (
        <Badge
            role="status"
            render={createElement('div')}
            className={cn(
                'shrink-0',
                undefined,
                'cursor-default',
                '',
                undefined,
                undefined,
            )}
        >
            {'Auto-tagging failed'}
        </Badge>
    ) : null
    const shouldShowPendingTagsSkeleton =
        hasActiveLibraryAutoTaggingRules &&
        !hideMetadataFooter &&
        !isAutoTagging &&
        !hasAutoTaggingFailure &&
        (shouldShowPendingImportSkeleton ||
            (isEntitySaving && resultTagIds.length === 0))
    const pendingTagsSkeleton = shouldShowPendingTagsSkeleton ? (
        <ResultCardTagPillSkeleton testId="pending-import-tags-skeleton" />
    ) : null
    const tagPills =
        beforeTags != null ||
        uploadStatusPill != null ||
        autoTaggingPill != null ||
        renderedTagPills != null ||
        pendingTagsSkeleton != null ? (
            <>
                {beforeTags}
                {uploadStatusPill}
                {autoTaggingPill}
                {renderedTagPills}
                {pendingTagsSkeleton}
            </>
        ) : null
    const tagsElement =
        !hideMetadataFooter && tagPills ? (
            <div
                className={cn(
                    'f3-TagsFooterContent w-full box-border flex items-end justify-between gap-2',
                )}
            >
                <TagPillGroup className="flex flex-wrap items-center gap-1 min-w-0">
                    {tagPills}
                </TagPillGroup>
            </div>
        ) : null
    // The select buttons and the action cluster follow the selection mode
    // themselves, so entering or leaving it renders only them.
    const canShowFooterActions =
        footerOverride == null &&
        !hideMetadataFooter &&
        !effectiveDisableActions
    const shouldShowFooterMoreButton =
        canShowFooterActions && !hasDashboardActionSheet
    const shouldShowFooterNotesButton =
        canShowFooterActions &&
        (!hasDashboardActionSheet || displayContext === 'dashboard') &&
        canShowNotesAction
    const shouldShowFooterSelectionShortcut =
        (shouldShowFooterMoreButton || shouldShowFooterNotesButton) &&
        resultActions?.toggleSelection != null
    const shouldShowFooterActionCluster =
        shouldShowFooterMoreButton ||
        shouldShowFooterSelectionShortcut ||
        shouldShowFooterNotesButton
    const selectionShortcutProps = {
        selectionMode,
        isMultiSelected: isMultiSelected === true,
        showsOnlyWhileSelecting: hasDashboardActionSheet,
        onPointerDown: isTouchDevice
            ? handleSelectShortcutPointerDown
            : undefined,
        onClick: handleSelectShortcutClick,
        buttonVariant: 'outline' as const,
    }
    const shouldShowAnnotationNotesShortcut = false
    const shouldKeepNotesShortcutVisible = false
    const footerNotesButton = shouldShowFooterNotesButton ? (
        <ResultCardNotesButton
            {...notesAction}
            onPointerDown={
                isTouchDevice ? handleNotesShortcutPointerDown : undefined
            }
            onClick={handleNotesShortcutClick}
            buttonVariant="outline"
        />
    ) : null
    const footerMoreButton = shouldShowFooterMoreButton ? (
        <LazyTooltip
            render={
                <MenuTrigger
                    handle={actionMenuHandle}
                    onClick={handleActionMenuTriggerClick}
                    render={
                        <OverlayButton
                            size="icon-sm"
                            ref={setActionMenuTriggerElement}
                            aria-label={actionMenuAriaLabel}
                        >
                            <EllipsisIcon />
                        </OverlayButton>
                    }
                />
            }
            onPointerEnter={armActionMenu}
            onFocus={armActionMenu}
            content={'Actions'}
        />
    ) : null
    const footerSelectionButton = shouldShowFooterSelectionShortcut ? (
        <ResultCardSelectionShortcut {...selectionShortcutProps} />
    ) : null
    const shouldRenderDatePillInMetadataFooter =
        viewMode !== 'list' || shouldRenderDatePillInMetadataFooterForList
    const footerDatePill =
        shouldRenderDatePillInMetadataFooter && datePill != null ? (
            entity.type === 'annotation' ? (
                <span className="inline-flex invisible group-hover/result-card:visible group-focus-within/result-card:visible">
                    {datePill}
                </span>
            ) : (
                datePill
            )
        ) : null
    const leadingMetadataFooterContent =
        viewMode === 'list'
            ? shouldRenderDatePillInMetadataFooterForList
                ? footerDatePill
                : null
            : (savingStatusPill ?? footerDatePill)
    const hasMetadataFooterContent =
        !hideMetadataFooter &&
        !(isAnnotationEditing && entity.type === 'annotation') &&
        Boolean(
            leadingMetadataFooterContent ||
            afterTags ||
            footerHeader ||
            footerActions ||
            footerOverride,
        )
    const renderMetadataFooter = (centerControl?: ReactNode) =>
        hasMetadataFooterContent ? (
            <div
                className={cn(
                    'flex flex-col items-stretch gap-1 w-full min-w-0',
                )}
            >
                {footerOverride ?? (
                    <>
                        {footerHeader}
                        <div className="flex items-center justify-between gap-2 w-full min-w-0">
                            <div
                                className={cn(
                                    'flex items-center gap-1 min-w-0',
                                    centerControl != null && 'flex-1',
                                )}
                            >
                                {leadingMetadataFooterContent}
                                {afterTags}
                                {centerControl != null &&
                                leadingMetadataFooterContent == null &&
                                afterTags == null ? (
                                    <div
                                        aria-hidden
                                        className="w-16 h-7.5 flex-none pointer-events-none"
                                    />
                                ) : null}
                            </div>
                            {centerControl != null ? (
                                <div className="flex items-center justify-center min-w-0 shrink-0">
                                    {centerControl}
                                </div>
                            ) : null}
                            <div
                                className={cn(
                                    'flex items-center gap-1 justify-end',
                                    centerControl != null
                                        ? 'flex-1 min-w-0'
                                        : 'shrink-0',
                                )}
                            >
                                {footerActions}
                            </div>
                        </div>
                    </>
                )}
            </div>
        ) : null
    const metadataFooter = renderMetadataFooter()
    const shouldOverlayTagsOnCollapsedText =
        (entity.type === 'annotation' &&
            (isCompact ||
                (shouldUseFixedCollapsedHeight &&
                    resolvedShrinkMode !== 'annotation-preview'))) ||
        (entity.type === 'pdf' &&
            (isCompact || shouldUsePendingPdfCollapsedLayout))
    const shouldOverlayMetadataFooter =
        shouldOverlayTagsOnMedia || shouldOverlayTagsOnCollapsedText
    const collapsedMetadataFooter = renderMetadataFooter(
        isExpansionInteractive ? (
            <div
                data-testid="shrinkable-footer-caret"
                aria-hidden="true"
                className={cn(
                    "flex items-center justify-center size-7.5 flex-none pointer-events-none z-7 [.f3-ShrunkFooter[data-result-card-interactive='true']_&]:pointer-events-auto before:size-3.5",
                )}
            />
        ) : undefined,
    )
    const shouldRenderCollapsedMetadataFooter =
        (shouldOverlayMetadataFooter || isCompact) &&
        viewMode !== 'list' &&
        collapsedMetadataFooter != null
    const expandedMetadataFooter = renderMetadataFooter(
        <div
            data-testid="shrinkable-footer-caret"
            aria-hidden="true"
            className={cn(
                "flex items-center justify-center size-7.5 flex-none pointer-events-none z-7 [.f3-ShrunkFooter[data-result-card-interactive='true']_&]:pointer-events-auto before:size-3.5",
            )}
        />,
    )
    const shouldRenderExpandedMetadataFooter =
        !disableExpandControls &&
        !forceExpanded &&
        state.isCardExpanded &&
        isShrinkable &&
        viewMode !== 'list' &&
        expandedMetadataFooter != null
    const shouldOverlayExpandedMetadataFooter =
        useOverlayCollapseControl && shouldRenderExpandedMetadataFooter
    const shouldRenderInlineMetadataFooter =
        viewMode === 'list'
            ? shouldRenderDatePillInMetadataFooterForList
            : !shouldRenderCollapsedMetadataFooter &&
              !shouldRenderExpandedMetadataFooter
    const collapsedFooterPlacement =
        hasMedia && viewMode !== 'list' ? 'overlay' : 'inline'
    const listMetadataTags =
        viewMode === 'list' && tagsElement ? (
            <span
                role="presentation"
                data-result-card-interactive="true"
                onClick={(event) => event.stopPropagation()}
            >
                {tagsElement}
            </span>
        ) : null
    const shrunkFooter = shouldRenderCollapsedMetadataFooter ? (
        <Button
            variant="ghost"
            render={<div />}
            data-testid="shrunk-footer"
            data-result-card-interactive={
                isExpansionInteractive ? 'true' : undefined
            }
            role={isExpansionInteractive ? 'button' : undefined}
            tabIndex={isExpansionInteractive ? 0 : undefined}
            aria-label={
                isExpansionInteractive ? 'Expand result card' : undefined
            }
            aria-expanded={isExpansionInteractive ? false : undefined}
            onClick={
                isExpansionInteractive
                    ? (event) =>
                          logic.handleShrunkFooterClick(event, {
                              canExpandCollapsedCard: isExpansionInteractive,
                          })
                    : undefined
            }
            onKeyDown={
                isExpansionInteractive
                    ? (event) =>
                          logic.handleExpandControlKeyDown(event, {
                              canExpandCollapsedCard: isExpansionInteractive,
                          })
                    : undefined
            }
            className={cn(
                'f3-ShrunkFooter group-data-result-card-measuring-shrink/card:hidden',
                (collapsedFooterPlacement ?? 'overlay') === 'inline'
                    ? 'relative bottom-auto left-auto right-auto w-full'
                    : 'absolute bottom-2 left-0 right-0 w-auto',
                'flex items-end overflow-hidden isolate z-8 hover:bg-transparent',
                isExpansionInteractive ? 'cursor-pointer' : 'cursor-default',
                'before:absolute before:inset-0 before:pointer-events-none before:z-0',
            )}
        >
            {
                <div className="flex flex-wrap gap-1 w-full justify-start pointer-events-auto relative z-1">
                    {collapsedMetadataFooter}
                </div>
            }
        </Button>
    ) : null
    const collapsedExpandFooter =
        isExpansionInteractive && shrunkFooter == null ? (
            <Button
                variant={viewMode === 'list' ? 'link' : 'ghost'}
                render={<div />}
                data-testid="collapsed-expand-footer"
                data-result-card-interactive="true"
                role="button"
                tabIndex={0}
                aria-label="Expand result card"
                aria-expanded={false}
                onClick={(event) =>
                    logic.handleShrunkFooterClick(event, {
                        canExpandCollapsedCard: isExpansionInteractive,
                    })
                }
                onKeyDown={(event) =>
                    logic.handleExpandControlKeyDown(event, {
                        canExpandCollapsedCard: isExpansionInteractive,
                    })
                }
                className="f3-ShrunkFooter group-data-result-card-measuring-shrink/card:hidden absolute bottom-0 left-0 right-0 flex items-end w-auto overflow-hidden isolate z-8 cursor-pointer before:absolute before:inset-0 before:pointer-events-none before:z-0"
            >
                {
                    <div className="flex flex-wrap gap-1 w-full justify-center pointer-events-auto relative z-1">
                        {
                            <div
                                data-testid="shrinkable-footer-caret"
                                aria-hidden="true"
                                className={cn(
                                    "flex items-center justify-center size-7.5 flex-none pointer-events-none z-7 [.f3-ShrunkFooter[data-result-card-interactive='true']_&]:pointer-events-auto before:size-3.5",
                                )}
                            />
                        }
                    </div>
                }
            </Button>
        ) : null
    const stackedCollapsedFooter =
        isCompact && viewMode !== 'list' && !hasMedia
            ? (shrunkFooter ?? collapsedExpandFooter)
            : null
    const contentShrinkFooter =
        stackedCollapsedFooter == null
            ? (shrunkFooter ?? collapsedExpandFooter)
            : undefined
    const expandedCollapseFooter =
        useOverlayCollapseControl &&
        !disableExpandControls &&
        !forceExpanded &&
        state.isCardExpanded &&
        isShrinkable ? (
            shouldOverlayExpandedMetadataFooter ? (
                <Button
                    variant="ghost"
                    render={<div />}
                    data-testid="expanded-collapse-footer"
                    data-result-card-interactive="true"
                    role="button"
                    tabIndex={0}
                    aria-label="Collapse result card"
                    aria-expanded={true}
                    onClick={(event) => logic.handleCollapseControlClick(event)}
                    onKeyDown={(event) =>
                        logic.handleCollapseControlKeyDown(event)
                    }
                    className="f3-ShrunkFooter absolute bottom-0 left-0 right-0 flex items-end w-auto overflow-hidden isolate z-8 cursor-pointer before:absolute before:inset-0 before:pointer-events-none before:z-0"
                >
                    {
                        <div className="flex flex-wrap gap-1 w-full justify-start pointer-events-auto relative z-1">
                            {expandedMetadataFooter}
                        </div>
                    }
                </Button>
            ) : (
                <Button
                    variant={viewMode === 'list' ? 'link' : 'ghost'}
                    render={<div />}
                    data-testid="expanded-collapse-footer"
                    data-result-card-interactive="true"
                    role="button"
                    tabIndex={0}
                    aria-label="Collapse result card"
                    aria-expanded={true}
                    onClick={(event) => logic.handleCollapseControlClick(event)}
                    onKeyDown={(event) =>
                        logic.handleCollapseControlKeyDown(event)
                    }
                    className="f3-ShrunkFooter absolute bottom-0 left-0 right-0 flex items-end w-auto overflow-hidden isolate z-8 cursor-pointer before:absolute before:inset-0 before:pointer-events-none before:z-0"
                >
                    {
                        <div className="flex flex-wrap gap-1 w-full justify-center pointer-events-auto relative z-1">
                            {
                                <div
                                    data-testid="shrinkable-footer-caret"
                                    aria-hidden="true"
                                    className={cn(
                                        "flex items-center justify-center size-7.5 flex-none pointer-events-none z-7 [.f3-ShrunkFooter[data-result-card-interactive='true']_&]:pointer-events-auto before:size-3.5",
                                    )}
                                />
                            }
                        </div>
                    }
                </Button>
            )
        ) : null
    const renderedChildren =
        typeof children === 'function'
            ? children({
                  isCompact,
                  isCardExpanded,
                  isPreviewCollapsed,
                  textBodyRef: (element) => logic.setTextBodyElement(element),
                  isTextBodyClamped,
                  collapsedTextLines: resolvedCollapsedTextLines,
                  listMetadataTags,
                  onShrinkMeasurementPending: handleShrinkMeasurementPending,
                  onContentReadyForShrinkMeasurement:
                      measureCurrentShrinkability,
              })
            : children
    const shouldShowListSelectionShortcut =
        viewMode === 'list' &&
        !isCardSaving &&
        !isPendingPlaceholderRow &&
        resultActions?.toggleSelection != null
    const shouldShowDefaultActionCluster =
        viewMode !== 'list' && !effectiveDisableActions
    const cardFrameHeightStyle =
        state.animatedCardHeight != null
            ? {
                  height: state.animatedCardHeight,
                  minHeight: state.animatedCardHeight,
              }
            : shouldUseFixedCollapsedHeight
              ? {
                    height: effectiveFixedCollapsedHeight,
                    minHeight: effectiveFixedCollapsedHeight,
                }
              : undefined
    const cardFrameStyle = {
        ...cardFrameHeightStyle,
        '--memex-result-card-action-reserve': '0px',
    } as CSSProperties
    const heightLayoutSignature = [
        effectiveFixedCollapsedHeight,
        isCardExpanded,
        isCardSaving,
        isCompact,
        isShrinkMeasurementPending,
        isShrinkable,
        maxExpandedHeight,
        shouldShowPendingTagsSkeleton,
        shouldUseFixedCollapsedHeight,
        state.animatedCardHeight,
        state.isCardHeightAnimating,
        state.naturalCardHeight,
        state.shrunkTextHeight,
    ].join('|')
    // Effect: tells the virtualized parent to measure this card's DOM height again after a layout-affecting change.
    useLayoutEffect(() => {
        if (heightMeasurementKey == null) {
            return
        }
        // The grid's exact height describes only the collapsed preview.
        onResultCardHeightMayChange?.(
            heightMeasurementKey,
            isCardExpanded ? 'expanded' : 'collapsed',
        )
    }, [
        heightMeasurementKey,
        isCardExpanded,
        // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a changed signature means a changed card height
        heightLayoutSignature,
        onResultCardHeightMayChange,
    ])
    const handleCardFrameRef = logic.getCardFrameRef(onFrameElementChange)
    const isCardDraggable =
        !effectiveDisableActions &&
        !shouldDisablePdfReferenceActions &&
        !hasDashboardActionSheet &&
        !state.isTagPickerOpen
    // Touch layouts keep their tap and long-press handling, so only pointer
    // layouts get the link that the browser opens on modified clicks.
    const shouldRenderCardLink =
        getLinkUrl != null &&
        !hasDashboardActionSheet &&
        !selectOnlyInteractions
    const shouldEnableLongPressActionMenu =
        !effectiveDisableActions &&
        !state.isTagPickerOpen &&
        (shouldUseDashboardTouchInteractions || shouldForceMobileActionSheet)
    return (
        <>
            <QuotedTweetExpansionContext.Provider value={logic}>
                <ResultCardFrame
                    className={cn(
                        'result-card-frame group/result-card',
                        // The link takes the clicks on the card; its controls stay clickable.
                        shouldRenderCardLink &&
                            '*:pointer-events-none [&_:is(button,a,input,textarea,select,iframe,video,audio,[role=button],[contenteditable=true],[data-result-card-interactive=true],[data-inline-video-player=true],[data-result-card-action-menu=true],[data-result-card-tag-pill=true],[data-memex-overlay=true])]:pointer-events-auto',
                    )}
                    ref={handleCardFrameRef}
                    role="article"
                    aria-label={cardAccessibleName}
                    data-content-id={entity.id}
                    data-content-type={entity.type}
                    data-view-mode={viewMode}
                    data-index={index}
                    data-result-card-expanded={
                        isCardExpanded ? 'true' : undefined
                    }
                    data-result-card-fixed-collapsed-height={
                        shouldUseFixedCollapsedHeight &&
                        effectiveFixedCollapsedHeight != null
                            ? effectiveFixedCollapsedHeight
                            : undefined
                    }
                    data-result-card-can-drag={
                        isCardDraggable ? 'true' : undefined
                    }
                    data-result-card-long-press-menu={
                        shouldEnableLongPressActionMenu ? 'true' : undefined
                    }
                    data-result-card-focused={isSelected ? 'true' : undefined}
                    aria-busy={isCardSaving || undefined}
                    $isFocused={isSelected}
                    $isSelected={showSelectionBorder}
                    $suppressFocusRing={isShrinkable && !isSelected}
                    $suppressHoverStyle={hasFocusedResult}
                    $viewMode={viewMode}
                    $shouldShrink={isExpansionInteractive}
                    $showShrinkOverflowIndicator={
                        isCompact && (!hasMedia || shouldOverlayMetadataFooter)
                    }
                    $showTouchShrinkOverflowIndicator={
                        isTouchDevice &&
                        isCompact &&
                        (!hasMedia || shouldOverlayMetadataFooter)
                    }
                    $isHeightBounded={shouldUseFixedCollapsedHeight}
                    $shouldTransitionHeight={
                        entity.type !== 'annotation' ||
                        state.isCardHeightAnimating
                    }
                    $fixedCollapsedHeight={effectiveFixedCollapsedHeight}
                    $maxExpandedHeight={maxExpandedHeight}
                    $hasMedia={hasMedia}
                    $isEditing={isEditingAnnotation}
                    $isFrameless={frameless}
                    $uploadProgress={uploadState?.progress}
                    $uploadStatus={
                        uploadState?.status === 'processing'
                            ? 'uploading'
                            : uploadState?.status
                    }
                    draggable={false}
                    onPointerDownCapture={(
                        event: PointerEvent<HTMLDivElement>,
                    ) =>
                        logic.handleCardPointerDownCapture(event, {
                            canDrag: isCardDraggable,
                        })
                    }
                    onMouseDownCapture={(event: MouseEvent<HTMLDivElement>) =>
                        logic.handleCardPointerDownCapture(event, {
                            canDrag: isCardDraggable,
                        })
                    }
                    onMouseDown={(event: MouseEvent<HTMLDivElement>) =>
                        logic.handleCardPointerDownCapture(event, {
                            canDrag: isCardDraggable,
                        })
                    }
                    onPointerDown={(event: PointerEvent<HTMLDivElement>) =>
                        logic.handleCardLongPressPointerDown(event, {
                            isEnabled: shouldEnableLongPressActionMenu,
                        })
                    }
                    onPointerMove={(event: PointerEvent<HTMLDivElement>) =>
                        logic.handleCardLongPressPointerMove(event)
                    }
                    onPointerUp={() => logic.handleCardLongPressPointerEnd()}
                    onPointerCancel={() =>
                        logic.handleCardLongPressPointerEnd()
                    }
                    onDragStart={(event: DragEvent<HTMLDivElement>) =>
                        logic.handleDragStart(event, {
                            disableActions:
                                effectiveDisableActions ||
                                shouldDisablePdfReferenceActions,
                            entity,
                            isObsidianHostedSurface,
                            transferInput: getTransferInput(),
                        })
                    }
                    onClick={(event: MouseEvent<HTMLDivElement>) =>
                        logic.handleCardClick(event, {
                            disableActions: effectiveDisableActions,
                            disableClickToExpand,
                            isSelectionViewActive:
                                isResultCardSelectionViewActive(selectionMode),
                            shouldShowDashboardActionSheet:
                                shouldOpenDashboardActionSheetOnCardClick &&
                                entity.type !== 'chatThread',
                            entityId: selectionActionContentId ?? entity.id,
                            index,
                            onClick,
                            onToggleSelection: resultActions?.toggleSelection,
                            onSelectRange: resultActions?.selectRange,
                            canExpandCollapsedCard: isExpansionInteractive,
                        })
                    }
                    onContextMenu={(event: MouseEvent<HTMLDivElement>) =>
                        logic.handleCardContextMenu(event)
                    }
                    onDoubleClick={
                        shouldEnableDoubleClick
                            ? (event: MouseEvent<HTMLDivElement>) =>
                                  logic.handleCardDoubleClick(
                                      event,
                                      onDoubleClick,
                                  )
                            : undefined
                    }
                    onFocus={logic.handleCardFocus}
                    onPointerEnter={handleResultCardPointerEnter}
                    onPointerLeave={handleResultCardPointerLeave}
                    onMouseEnter={handleResultCardMouseEnter}
                    onMouseLeave={handleResultCardPointerLeave}
                    onClickCapture={(event: MouseEvent<HTMLDivElement>) =>
                        logic.handleCardFrameClickCapture(event, {
                            selectOnlyInteractions,
                            isSelectionViewActive:
                                isResultCardSelectionViewActive(selectionMode),
                            onClick,
                            canExpandCollapsedCard: isExpansionInteractive,
                        })
                    }
                    onTransitionEnd={(event) => {
                        if (event.target !== event.currentTarget) {
                            return
                        }
                        logic.handleCardHeightTransitionEnd(event.propertyName)
                    }}
                    style={cardFrameStyle}
                >
                    {shouldRenderCardLink ? (
                        // oxlint-disable-next-line jsx-a11y/anchor-is-valid -- href is populated lazily on pointer enter/down by syncCardLinkUrl; the anchor is aria-hidden and tabIndex=-1
                        <a
                            data-result-card-link="true"
                            aria-hidden="true"
                            tabIndex={-1}
                            draggable={false}
                            className="absolute inset-0"
                            onPointerEnter={(
                                event: PointerEvent<HTMLAnchorElement>,
                            ) => logic.syncCardLinkUrl(event, getLinkUrl)}
                            onPointerDown={(
                                event: PointerEvent<HTMLAnchorElement>,
                            ) => logic.syncCardLinkUrl(event, getLinkUrl)}
                        />
                    ) : null}
                    {annotationAuthorHeader}
                    {contentHeader}
                    {viewMode === 'list' &&
                    !shouldRenderDatePillInMetadataFooterForList &&
                    (savingStatusPill ?? datePill) != null ? (
                        <div
                            role="presentation"
                            data-result-card-interactive="true"
                            onClick={(event: MouseEvent<HTMLDivElement>) =>
                                event.stopPropagation()
                            }
                            className={cn(
                                'flex pointer-events-auto absolute top-3 right-3 z-10',
                                // A note card shows its date on hover or when focus is within the card.
                                !isCardSaving &&
                                    entity.type === 'annotation' &&
                                    'invisible group-hover/result-card:visible group-focus-within/result-card:visible',
                            )}
                        >
                            {savingStatusPill ?? datePill}
                        </div>
                    ) : null}
                    {shouldShowListSelectionShortcut &&
                    !shouldShowFooterSelectionShortcut ? (
                        <ResultCardListSelectionShortcut
                            {...selectionShortcutProps}
                        />
                    ) : null}
                    <HeightStabilizedContent
                        viewMode={viewMode}
                        contentRef={(element) =>
                            logic.setContentElement(element)
                        }
                        textContentRef={(element) =>
                            logic.setTextContentElement(element)
                        }
                        shouldShrink={
                            resolvedShrinkMode !== 'text-body' &&
                            resolvedShrinkMode !== 'annotation-preview' &&
                            isCompact
                        }
                        shouldScrollWithinCard={
                            maxExpandedHeight != null &&
                            !isCompact &&
                            !shouldUseFixedCollapsedHeight
                        }
                        onTextClick={
                            isExpansionInteractive
                                ? (event) =>
                                      logic.handleTextClick(event, {
                                          canExpandCollapsedCard:
                                              isExpansionInteractive,
                                      })
                                : undefined
                        }
                        renderMediaBeforeChildren={
                            shouldRenderMediaBeforeChildren
                        }
                        shrunkTextHeight={state.shrunkTextHeight}
                        alignContentToStart={alignContentToStart}
                        anchorMediaToBottom={shouldAnchorMediaToBottom}
                        hasMediaTopSpacing={shouldUseSocialMediaTopSpacing}
                        wrapListContentColumn={wrapListContentColumn}
                        reserveListActionSpace={entity.type !== 'twitter'}
                        preserveTagsWhenShrunk={preserveTagsWhenShrunk}
                        usesNestedRowMediaSlots={
                            viewMode === 'list' &&
                            (gateQuotedTweetExpansion ||
                                usesNestedRowMediaSlots)
                        }
                        tags={
                            viewMode !== 'list' &&
                            tagsElement && (
                                <div
                                    className={cn(
                                        "flex gap-1 py-2 w-full box-border [&_[data-result-card-tag-pill='true']]:h-6 [&_[data-result-card-tag-pill='true']]:whitespace-nowrap [&_[data-result-card-tag-pill='true']]:gap-0.5 [&_[data-result-card-tag-pill='true']_svg]:w-3 [&_[data-result-card-tag-pill='true']_svg]:h-3",
                                    )}
                                >
                                    {tagsElement}
                                </div>
                            )
                        }
                        media={media}
                        mediaFooter={
                            hasMedia && viewMode !== 'list'
                                ? (expandedCollapseFooter ??
                                  contentShrinkFooter)
                                : undefined
                        }
                        overlayFooter={
                            !hasMedia || viewMode === 'list'
                                ? (expandedCollapseFooter ??
                                  contentShrinkFooter)
                                : undefined
                        }
                    >
                        {renderedChildren}
                    </HeightStabilizedContent>
                    {stackedCollapsedFooter}
                    {shouldRenderInlineMetadataFooter &&
                    metadataFooter != null ? (
                        <div
                            className={cn(
                                'pt-2 pb-1 px-1.5 w-full box-border',
                                stickyMetadataFooter &&
                                    'fixed z-3 bottom-0 inset-x-0',
                            )}
                        >
                            {metadataFooter}
                        </div>
                    ) : null}
                    {!useOverlayCollapseControl &&
                        !forceExpanded &&
                        state.isCardExpanded &&
                        isShrinkable &&
                        (shouldRenderExpandedMetadataFooter ? (
                            <Button
                                variant="ghost"
                                render={<div />}
                                data-testid="expanded-collapse-footer"
                                data-result-card-interactive="true"
                                role="button"
                                tabIndex={0}
                                aria-label="Collapse result card"
                                aria-expanded={true}
                                onClick={(event) =>
                                    logic.handleCollapseControlClick(event)
                                }
                                onKeyDown={(event) =>
                                    logic.handleCollapseControlKeyDown(event)
                                }
                                className="f3-ShrunkFooter relative bottom-auto left-auto right-auto flex items-end w-full overflow-hidden isolate z-8 cursor-pointer before:absolute before:inset-0 before:pointer-events-none before:z-0"
                            >
                                {
                                    <div className="flex flex-wrap gap-1 w-full justify-start pointer-events-auto relative z-1">
                                        {expandedMetadataFooter}
                                    </div>
                                }
                            </Button>
                        ) : (
                            <Button
                                variant={viewMode === 'list' ? 'link' : 'ghost'}
                                render={<div />}
                                data-testid="expanded-collapse-footer"
                                data-result-card-interactive="true"
                                role="button"
                                tabIndex={0}
                                aria-label="Collapse result card"
                                aria-expanded={true}
                                onClick={(event) =>
                                    logic.handleCollapseControlClick(event)
                                }
                                onKeyDown={(event) =>
                                    logic.handleCollapseControlKeyDown(event)
                                }
                                className="f3-ShrunkFooter relative bottom-auto left-auto right-auto flex items-end w-full overflow-hidden isolate z-8 cursor-pointer before:absolute before:inset-0 before:pointer-events-none before:z-0"
                            >
                                {
                                    <div className="flex flex-wrap gap-1 w-full justify-center pointer-events-auto relative z-1">
                                        {
                                            <div
                                                data-testid="shrinkable-footer-caret"
                                                aria-hidden="true"
                                                className={cn(
                                                    "flex items-center justify-center size-7.5 flex-none pointer-events-none z-7 [.f3-ShrunkFooter[data-result-card-interactive='true']_&]:pointer-events-auto before:size-3.5",
                                                )}
                                            />
                                        }
                                    </div>
                                }
                            </Button>
                        ))}
                    {shouldShowFooterActionCluster && (
                        <div
                            data-result-card-interactive={
                                viewMode === 'list' ? 'true' : undefined
                            }
                            className={cn(
                                'absolute flex items-center',
                                viewMode === 'list'
                                    ? 'right-3 bottom-2 z-20 pointer-events-none max-sm:right-2 max-sm:bottom-1'
                                    : 'bottom-4 right-4.5 z-10',
                            )}
                        >
                            <ResultCardFooterControls
                                hoverControls={hoverControls}
                                mountsAtOnce={
                                    isSelected === true ||
                                    state.isActionMenuOpen ||
                                    hasDashboardActionSheet
                                }
                                notesAction={notesAction}
                                notesButton={footerNotesButton}
                            >
                                {footerMoreButton}
                                {footerSelectionButton}
                            </ResultCardFooterControls>
                            {viewMode === 'list' && state.isActionMenuArmed && (
                                <LazyResultCardActionMenu
                                    handle={actionMenuHandle}
                                    isOpen={state.isActionMenuOpen}
                                    items={resultCardListMenuItems}
                                    anchor={state.actionMenuTriggerElement}
                                    shadowRoot={shadowRoot}
                                    onOpen={openActionMenu}
                                    onClose={logic.closeActionMenu}
                                    errorHandling={bgModules?.errorHandling}
                                />
                            )}
                        </div>
                    )}
                    {shouldShowDefaultActionCluster && (
                        <ResultCardDefaultActionCluster
                            selectionMode={selectionMode}
                            isMultiSelected={isMultiSelected === true}
                            isMenuOpen={
                                state.isTagPickerOpen || state.isActionMenuOpen
                            }
                            showsOnlyWhileSelecting={hasDashboardActionSheet}
                        >
                            {state.isActionMenuArmed && (
                                <LazyResultCardActionMenu
                                    handle={actionMenuHandle}
                                    isOpen={state.isActionMenuOpen}
                                    items={resultCardListMenuItems}
                                    anchor={state.actionMenuTriggerElement}
                                    shadowRoot={shadowRoot}
                                    onOpen={openActionMenu}
                                    onClose={logic.closeActionMenu}
                                    errorHandling={bgModules?.errorHandling}
                                />
                            )}
                        </ResultCardDefaultActionCluster>
                    )}
                    {state.isTemplateEditorOpen &&
                        resultTemplateContentType != null && (
                            <LazyResultCardTemplateEditor
                                shadowRoot={shadowRoot}
                                entity={entity}
                                userId={currentUserId}
                                tagEntitiesById={tagEntitiesById}
                                contentEntitiesById={contentEntitiesById}
                                referencesByContentEntityId={
                                    referencesByContentEntityId
                                }
                                resultTemplateSettings={resultTemplateSettings}
                                runtimeConfig={services?.runtimeConfig}
                                initialContentType={resultTemplateContentType}
                                showEmbedOption={isObsidianHostedSurface}
                                onSave={saveResultTemplate}
                                onClose={logic.closeTemplateEditor}
                                errorHandling={bgModules?.errorHandling}
                            />
                        )}
                    {state.isTagPickerOpen &&
                        (hasFullscreenTagPicker ? (
                            <LazyResultCardTagPickerOverlay
                                contentId={tagPickerContentId}
                                title={getEntityShareTitle(entity)}
                                fullscreen
                                renderAsBottomSheet={
                                    shouldRenderTagPickerAsBottomSheet
                                }
                                bottomSheetPortalContainer={
                                    mobileActionSheetPortalContainer
                                }
                                portalContainer={
                                    hasShadowRoot
                                        ? 'shadow-root'
                                        : 'document-body'
                                }
                                onClose={() => logic.closeTagPicker()}
                                errorHandling={bgModules?.errorHandling}
                            />
                        ) : shouldUseDashboardTouchInteractions &&
                          dashboardViewType === 'mobileTablet' ? (
                            <LazyResultCardTagPickerOverlay
                                contentId={tagPickerContentId}
                                title={getEntityShareTitle(entity)}
                                portalContainer={
                                    hasShadowRoot
                                        ? 'shadow-root'
                                        : 'document-body'
                                }
                                onClose={() => logic.closeTagPicker()}
                                errorHandling={bgModules?.errorHandling}
                            />
                        ) : (
                            <LazyResultCardTagPicker
                                contentIds={[tagPickerContentId]}
                                targetRef={state.resolvedTagPickerTarget}
                                placement={state.resolvedTagPickerPlacement}
                                onEscape={() => logic.closeTagPicker()}
                                onSurfaceElementChange={
                                    logic.setTagPickerSurfaceElement
                                }
                                errorHandling={bgModules?.errorHandling}
                            />
                        ))}
                    {state.isMobileActionSheetOpen &&
                        mobileActionSheetPortalContainer != null && (
                            <LazyResultCardMobileActionSheet
                                portalContainer={
                                    mobileActionSheetPortalContainer
                                }
                                style={mobileActionSheetStyle}
                                onClose={logic.closeMobileActionSheet}
                                entityType={entity.type}
                                shouldUseUnsavedActionMenu={
                                    shouldUseUnsavedActionMenu
                                }
                                effectiveDisableActions={Boolean(
                                    effectiveDisableActions,
                                )}
                                shouldDisablePdfReferenceActions={
                                    shouldDisablePdfReferenceActions
                                }
                                canShowNotesAction={canShowNotesAction}
                                canShowYoutubeTranscriptAction={
                                    canShowYoutubeTranscriptAction
                                }
                                canSaveForeignAnnotation={
                                    canSaveForeignAnnotation
                                }
                                isForeignAnnotationSaved={
                                    isForeignAnnotationSaved
                                }
                                isCopying={isCopying}
                                hasCopyFeedback={state.hasCopyFeedback}
                                mobileCopyActionLabel={mobileCopyActionLabel}
                                shouldKeepMobileSheetOpenForCopy={
                                    shouldKeepMobileSheetOpenForCopy
                                }
                                shareUrl={shareUrl}
                                nativeOpenTarget={nativeOpenTarget}
                                uiContext={uiContext}
                                isMultiSelected={isMultiSelected}
                                notesAction={notesAction}
                                notesActionIcon={notesActionIcon}
                                customMobileActionItems={
                                    customMobileActionItems
                                }
                                onRequestImageFullscreen={(event) => {
                                    event.stopPropagation()
                                    logic.requestImageNativeFullscreenFromCard()
                                }}
                                onOpenPrimary={openPrimaryFromMobileSheet}
                                onOpenExternally={openExternallyFromMobileSheet}
                                onSaveUnsavedResult={() =>
                                    logic.saveUnsavedResult({
                                        entity,
                                        saveUnsavedResult:
                                            resultActions?.saveUnsavedResult,
                                    })
                                }
                                onAddToAi={() =>
                                    logic.addToAiChat({
                                        entityId: actionTargetContentId,
                                        addSearchResultToAi:
                                            resultActions?.addSearchResultToAi,
                                    })
                                }
                                onOpenMobileTagPicker={
                                    logic.handleOpenMobileTagPicker
                                }
                                onOpenNotes={() =>
                                    logic.openNotes({
                                        entityId: notesReferenceCacheKey,
                                        showNotes: resultActions?.showNotes,
                                    })
                                }
                                onOpenYoutubeTranscript={openYoutubeTranscript}
                                onEdit={onEdit}
                                onSaveForeignAnnotation={() => {
                                    if (isForeignAnnotationSaved) {
                                        return
                                    }
                                    void resultActions?.saveAnnotationToLibrary?.(
                                        canonicalResultContentId,
                                    )
                                }}
                                onDelete={onDelete}
                                onCopy={() => {
                                    void handleCopyAction()
                                }}
                                onToggleSelection={() =>
                                    logic.toggleSelection({
                                        entityId:
                                            selectionActionContentId ??
                                            entity.id,
                                        index,
                                        toggleSelection:
                                            resultActions?.toggleSelection,
                                    })
                                }
                                onShare={() =>
                                    logic.shareResult({
                                        shareUrl: shareUrl ?? '',
                                        shareTitle: getEntityShareTitle(entity),
                                        errorHandling: bgModules?.errorHandling,
                                    })
                                }
                                errorHandling={bgModules?.errorHandling}
                            />
                        )}
                </ResultCardFrame>
            </QuotedTweetExpansionContext.Provider>
        </>
    )
}
const ResultCardWithHook = (props: ResultCardProps) => {
    const context = useUIContext()
    return (
        <ResultCardWithInjectedContext
            {...props}
            providedContext={props.providedContext ?? context}
        />
    )
}
const ResultCard = (props: ResultCardProps) => {
    const providedContext = props.providedContext
    if (providedContext != null) {
        return (
            <ResultCardWithInjectedContext
                {...props}
                providedContext={providedContext}
            />
        )
    }
    if (props.useExplicitDataOnly === true) {
        return <ResultCardWithInjectedContext {...props} />
    }
    return <ResultCardWithHook {...props} />
}

export { measureResultCardPretextTextBody } from './utils/pretext-text-measurement'
