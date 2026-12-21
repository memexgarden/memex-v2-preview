import { Alert } from '@/features/core/ui/coss/alert'
import { Avatar } from '@/features/core/ui/coss/avatar'
import { Button } from '@/features/core/ui/coss/button'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    CircleAlertIcon,
    FileTextIcon,
    RotateCwIcon,
    XIcon,
} from '@/features/icons'
import { HighlightedText } from '../result-cards/utils'
import { getPendingImportSkeletonVariant } from '../result-cards/utils/top-level-helpers'
import type { SearchResultEntity } from '../search-container/logic'
import { normalizeErrorMessage } from '../utils/normalize-error-message'
import { PdfMetadataLoading, PdfTitleLoading } from './pdf'
import type {
    ContentTypeRenderParams,
    ContentTypeRenderSpec,
} from './render-spec'
import {
    ResultCardDescriptionSkeleton,
    ResultCardMediaSkeleton,
    ResultCardTitleSkeleton,
} from './result-card-skeletons'
import { getDisplayHost, ResultCardTitleRow, WebMetadataLine } from './web'

const getPendingEntityUrl = (
    entity: ContentTypeRenderParams['entity'],
): string => {
    if ('url' in entity && typeof entity.url === 'string') {
        return entity.url
    }
    return ''
}

export const renderPendingUrlImportCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const {
        actions,
        entity,
        pendingSearchEntryErrorMessage,
        pendingSearchEntryFailedUrlInboxEntryId,
        pendingSearchEntryLoadState,
        query,
        uiContext,
        viewMode,
    } = params
    const url = getPendingEntityUrl(entity)
    const displayDomain = getDisplayHost(url)
    const spec: ContentTypeRenderSpec = {
        cardOnClick: () => {},
        tooltip:
            pendingSearchEntryLoadState === 'error'
                ? 'Failed to process saved content'
                : 'Processing saved content',
    }

    if (pendingSearchEntryLoadState === 'error') {
        const isDeletingFailedUrlInboxEntry =
            (entity as SearchResultEntity)
                .pendingSearchEntryDeletionInProgress === true
        const failedUrlInboxEntryActions =
            pendingSearchEntryFailedUrlInboxEntryId != null ? (
                <div className="flex flex-wrap gap-2">
                    <Button
                        onClick={(event) => {
                            event.stopPropagation()
                            void actions?.retryFailedUrlInboxEntry?.({
                                id: pendingSearchEntryFailedUrlInboxEntryId,
                                url,
                            })
                        }}
                        variant="ghost"
                        size="sm"
                        disabled={isDeletingFailedUrlInboxEntry}
                    >
                        <RotateCwIcon size="16px" className="shrink-0" />
                        {'Retry'}
                    </Button>
                    <Button
                        onClick={(event) => {
                            event.stopPropagation()
                            void actions?.removeFailedUrlInboxEntry?.(
                                pendingSearchEntryFailedUrlInboxEntryId,
                            )
                        }}
                        variant="ghost"
                        size="sm"
                        disabled={isDeletingFailedUrlInboxEntry}
                        loading={isDeletingFailedUrlInboxEntry}
                    >
                        <XIcon size="16px" className="shrink-0" />
                        {'Cancel'}
                    </Button>
                </div>
            ) : actions?.retryFailedUrlInboxEntry != null ||
              actions?.dismissPendingSearchEntry != null ? (
                <div className="flex flex-wrap gap-2">
                    {actions?.retryFailedUrlInboxEntry != null && url ? (
                        <Button
                            onClick={(event) => {
                                event.stopPropagation()
                                void actions.retryFailedUrlInboxEntry?.({
                                    id: entity.id,
                                    url,
                                })
                            }}
                            variant="ghost"
                            size="sm"
                        >
                            <RotateCwIcon size="16px" className="shrink-0" />
                            {'Retry'}
                        </Button>
                    ) : null}
                    {actions?.dismissPendingSearchEntry != null ? (
                        <Button
                            onClick={(event) => {
                                event.stopPropagation()
                                actions.dismissPendingSearchEntry?.(entity.id)
                            }}
                            variant="ghost"
                            size="sm"
                        >
                            <XIcon size="16px" className="shrink-0" />
                            {'Cancel'}
                        </Button>
                    ) : null}
                </div>
            ) : null

        spec.footerActions = failedUrlInboxEntryActions
        spec.shouldRenderDatePillInMetadataFooterForList =
            failedUrlInboxEntryActions != null
        spec.children = (
            <>
                {uiContext === 'search-results' && (
                    <div
                        data-result-card-mobile-action-target="true"
                        className={cn(
                            'flex items-center gap-3 min-w-0 shrink-0 mb-2',
                            viewMode === 'list' && 'mr-24',
                        )}
                    >
                        <CircleAlertIcon size="16px" className="shrink-0" />
                        <div
                            data-result-card-mobile-action-target="true"
                            className="text-base text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0"
                        >
                            <HighlightedText text={url} query={query} />
                        </div>
                    </div>
                )}
                <div className="result-card-text-section">
                    <Alert role="alert" className="block break-words">
                        {normalizeErrorMessage(
                            pendingSearchEntryErrorMessage,
                            'Processing failed. Try again.',
                        )}
                    </Alert>
                </div>
            </>
        )
        return spec
    }

    const skeletonVariant = getPendingImportSkeletonVariant(url)
    spec.beforeTags = null
    spec.media = <ResultCardMediaSkeleton viewMode={viewMode} />

    if (entity.type === 'pdf') {
        spec.children = ({ listMetadataTags }) => (
            <div
                data-testid="pending-import-pdf-skeleton"
                className="flex flex-col min-w-0 w-full box-border"
            >
                <ResultCardTitleRow
                    viewMode={viewMode}
                    icon={<FileTextIcon size="16px" className="shrink-0" />}
                >
                    <PdfTitleLoading />
                </ResultCardTitleRow>
                <WebMetadataLine
                    hasFavicon={false}
                    displayDomain={displayDomain}
                    listMetadataTags={
                        viewMode === 'list' ? listMetadataTags : undefined
                    }
                />
                <div className="result-card-text-section pt-1">
                    <PdfMetadataLoading viewMode={viewMode} />
                </div>
            </div>
        )
        return spec
    }

    spec.children = ({ listMetadataTags }) =>
        skeletonVariant === 'social-video' ? (
            <div
                data-testid="pending-import-social-skeleton"
                className={cn(
                    'flex flex-col gap-2 min-w-0 w-full box-border',
                    viewMode === 'list' && 'self-center flex-none',
                )}
            >
                <div
                    className={cn(
                        'flex items-center gap-3 min-w-0 mb-1',
                        viewMode === 'list' && 'mr-24',
                    )}
                >
                    <Avatar>
                        <Skeleton
                            data-testid="pending-import-avatar-skeleton"
                            className="block size-full"
                        />
                    </Avatar>
                    <div className="flex flex-1 flex-col gap-1.5 min-w-0">
                        <Skeleton
                            data-testid="pending-import-title-skeleton"
                            className="block h-4 w-1/2 max-w-full"
                        />
                        {displayDomain ? (
                            <span className="text-sm leading-none font-normal text-foreground/70 truncate">
                                {displayDomain}
                            </span>
                        ) : (
                            <Skeleton
                                data-testid="pending-import-skeleton-line"
                                className="block h-3 w-1/3 max-w-full"
                            />
                        )}
                    </div>
                </div>
                <ResultCardDescriptionSkeleton viewMode={viewMode} />
            </div>
        ) : (
            <div
                data-testid="pending-import-web-skeleton"
                className="flex flex-col min-w-0 w-full box-border"
            >
                <ResultCardTitleRow viewMode={viewMode}>
                    <ResultCardTitleSkeleton />
                </ResultCardTitleRow>
                <WebMetadataLine
                    showFaviconSkeleton
                    hasFavicon={false}
                    displayDomain={displayDomain}
                    listMetadataTags={
                        viewMode === 'list' ? listMetadataTags : undefined
                    }
                />
                <div className="result-card-text-section pt-1">
                    <ResultCardDescriptionSkeleton viewMode={viewMode} />
                </div>
            </div>
        )

    return spec
}
