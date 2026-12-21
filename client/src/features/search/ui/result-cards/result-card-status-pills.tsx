import { createElement, type ReactNode } from 'react'
import { Badge } from '@/features/core/ui/coss/badge'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { OverlayBadge } from '@/features/core/ui/project-registry/overlay-button/overlay-button'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { CalendarIcon } from '@/features/icons'
import { getNativeTitle } from '@/utils/native-title'
import { formatDateTime } from './utils/format-search-result-date'

export interface ResultCardUploadState {
    status: 'uploading' | 'processing' | 'failed' | 'complete'
    progress: number
    errorMessage?: string
}

export interface ResultCardStatusPillsParams {
    uploadState?: ResultCardUploadState
    isPdfIngestionFailed: boolean
    pdfFailureMessage?: string
    pdfProgressPill: ReactNode
    isPdfUploading: boolean
    isCardSaving: boolean
    isOverMedia: boolean
    shouldRenderDatePill: boolean
    shouldUsePublishedDate: boolean
    publishedAt?: number
    createdAt: number | string | Date
    tooltip?: string
    formattedSearchResultDate: string
}

export interface ResultCardStatusPills {
    uploadStatusPill: ReactNode
    savingStatusPill: ReactNode
    datePill: ReactNode
}

export function buildResultCardStatusPills(
    params: ResultCardStatusPillsParams,
): ResultCardStatusPills {
    const {
        uploadState,
        isPdfIngestionFailed,
        pdfFailureMessage,
        pdfProgressPill,
        isPdfUploading,
        isCardSaving,
        isOverMedia,
        shouldRenderDatePill,
        shouldUsePublishedDate,
        publishedAt,
        createdAt,
        tooltip,
        formattedSearchResultDate,
    } = params

    const uploadProgressPill =
        uploadState?.status === 'uploading' ? (
            <Badge
                render={createElement('div')}
                className="shrink-0 cursor-default"
            >{`Uploading ${Math.round(uploadState.progress * 100)}%`}</Badge>
        ) : uploadState?.status === 'processing' ? (
            <Badge
                render={createElement('div')}
                className="shrink-0 cursor-default"
            >
                {'Processing image'}
            </Badge>
        ) : null

    const uploadStatusPill =
        uploadState?.status === 'failed' ? (
            <Badge
                title={getNativeTitle(uploadState.errorMessage)}
                key="upload-status-pill"
                render={createElement('div')}
                className="shrink-0"
            >
                {'Upload failed'}
            </Badge>
        ) : isPdfIngestionFailed ? (
            <Badge
                title={getNativeTitle(pdfFailureMessage)}
                key="pdf-ingestion-status-pill"
                render={createElement('div')}
                className="shrink-0"
            >
                {'Indexing failed'}
            </Badge>
        ) : null

    const savingStatusPill = isCardSaving ? (
        <OverlayBadge
            isOverMedia={isOverMedia}
            data-testid="result-card-saving-indicator"
            render={createElement('div')}
            className="shrink-0 cursor-default"
        >
            <Spinner
                className="size-3"
                role="presentation"
                aria-hidden="true"
            />
            <span>Saving</span>
        </OverlayBadge>
    ) : null

    const datePillTooltip = isCardSaving
        ? 'Processing saved content'
        : uploadProgressPill != null
          ? uploadState?.status === 'processing'
              ? 'Processing image'
              : 'Uploading image'
          : pdfProgressPill != null
            ? isPdfUploading
                ? 'Uploading PDF'
                : 'Indexing PDF'
            : shouldUsePublishedDate && publishedAt != null
              ? `Published ${formatDateTime(publishedAt)}`
              : tooltip || `Saved ${formatDateTime(createdAt)}`

    const datePillContent =
        uploadProgressPill ??
        (shouldRenderDatePill
            ? (pdfProgressPill ??
              (!isCardSaving && formattedSearchResultDate.length > 0 ? (
                  <OverlayBadge
                      isOverMedia={isOverMedia}
                      render={createElement('div')}
                      className="shrink-0 cursor-default"
                  >
                      <CalendarIcon size="14px" className="shrink-0" />
                      {formattedSearchResultDate}
                  </OverlayBadge>
              ) : null))
            : null)

    const datePill =
        datePillContent != null ? (
            <LazyTooltip
                render={
                    <span className="inline-flex items-center flex-none max-w-full w-fit whitespace-nowrap align-middle">
                        {datePillContent}
                    </span>
                }
                delay={1000}
                content={datePillTooltip}
            />
        ) : null

    return { uploadStatusPill, savingStatusPill, datePill }
}
