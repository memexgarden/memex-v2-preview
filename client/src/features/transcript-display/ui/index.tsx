import { Fragment, useEffect, useRef, type FC, type ReactNode } from 'react'

import { Empty, EmptyDescription } from '@/features/core/ui/coss/empty'
import { Alert } from '@/features/core/ui/coss/alert'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Button } from '@/features/core/ui/coss/button'
import { Badge } from '@/features/core/ui/coss/badge'
import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { Toggle } from '@/features/core/ui/coss/toggle'

import { useLogic } from '@/features/core/logic/use-logic'
import {
    formatTranscriptTimestamp,
    splitTextBySearchTerm,
} from './transcript-text-helpers'
import { TranscriptDisplayLogic } from './transcript-display-logic'
import { TranscriptSegment } from '@app/common/features/transcript-display/types'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { OverlayButton } from '@/features/core/ui/project-registry/overlay-button/overlay-button'
import {
    AtSignIcon,
    CheckIcon,
    DownloadIcon,
    PlayIcon,
    PlusIcon,
    SearchIcon,
    TimerIcon,
} from '@/features/icons'

const TRANSCRIPT_SKELETON_CHUNK_PATTERNS = [
    ['78%', '92%', '84%', '56%'],
    ['64%', '88%', '73%'],
    ['90%', '76%', '82%', '68%', '42%'],
    ['72%', '95%', '61%', '80%'],
    ['86%', '69%', '91%'],
]
const TRANSCRIPT_SKELETON_CHUNKS = Array.from(
    { length: 20 },
    (_, chunkIndex) =>
        TRANSCRIPT_SKELETON_CHUNK_PATTERNS[
            chunkIndex % TRANSCRIPT_SKELETON_CHUNK_PATTERNS.length
        ],
)
export interface TranscriptDisplayProps {
    transcript: TranscriptSegment[] | null
    showTranscript: 'pristine' | 'running' | 'success' | 'error'
    searchTerm?: string
    onSearchTermChange?: (term: string) => void
    onSegmentClick?: (segment: TranscriptSegment) => void
    onJumpToCurrentTime?: () => void
    currentTime?: number
    className?: string
    height?: string
    segmentLayout?: 'inline' | 'stacked'
    density?: 'default' | 'compact'
    surface?: 'default' | 'transparent'
    showToolbar?: boolean
    getSegmentSpeakerLabel?: (segment: TranscriptSegment) => string | undefined
    onAddSegmentsAsReference?: (
        segments: TranscriptSegment[],
    ) => void | Promise<void>
    renderExportDropdown?: (params: {
        targetRef: HTMLElement | null
        onClose: () => void
        /** Empty when nothing is selected: then the whole transcript exports. */
        selectedSegments: TranscriptSegment[]
        onClearSelection: () => void
    }) => ReactNode
    /** Shown instead of the default notice when there is no transcript. */
    emptyState?: ReactNode
    /** Shown instead of the default notice when the transcript failed to load. */
    errorState?: ReactNode
    /** Shown at the top of the transcript body, above the segments. */
    bodyStatus?: ReactNode
}
export const TranscriptDisplay: FC<TranscriptDisplayProps> = (props) => {
    const logicInputs = props
    const { logic, state } = useLogic({
        LogicClass: TranscriptDisplayLogic,
        deps: {},
        inputs: logicInputs,
    })

    const {
        currentTime,
        onJumpToCurrentTime,
        className,
        height,
        segmentLayout = 'inline',
        density = 'default',
        surface = 'default',
        showToolbar = true,
        getSegmentSpeakerLabel,
        renderExportDropdown,
    } = props
    const showTranscript = props.showTranscript
    const transcript = props.transcript
    const transcriptContainerRef = useRef<HTMLDivElement>(null)
    const { setExportButtonElement } = logic
    const clusteredTranscript = logic.getClusteredTranscript(transcript)
    const activeSegmentIndex = logic.getActiveSegmentIndex(
        clusteredTranscript,
        currentTime,
        state.selectedSegmentStart,
    )
    // Effect: scroll position of the transcript container, which follows the active segment.
    useEffect(() => {
        if (state.isFollowAlongActive && activeSegmentIndex !== -1) {
            logic.scrollToActiveSegment(transcriptContainerRef.current)
        }
    }, [activeSegmentIndex, state.isFollowAlongActive, logic])
    const isLoadingTranscript =
        showTranscript === 'pristine' || showTranscript === 'running'
    const activeSearchTerm = state.searchTerm
    const displayTranscript = logic.getDisplayTranscript({
        clustered: clusteredTranscript,
        showTranscript,
        searchTerm: activeSearchTerm,
        getSegmentSpeakerLabel,
    })
    const hasTranscriptSegments = transcript != null && transcript.length > 0
    const shouldShowTranscriptSkeleton = isLoadingTranscript
    const shouldShowTranscriptHeader = showToolbar
    const selectedSegments = (transcript ?? []).filter((segment) =>
        logic.isSegmentSelected(segment, state.selectedSegmentKeys),
    )
    const selectedSegmentCount = selectedSegments.length
    const exportLabel =
        selectedSegmentCount > 0
            ? `Export ${selectedSegmentCount} selected ${selectedSegmentCount === 1 ? 'section' : 'sections'}`
            : 'Export transcript'
    return (
        <div
            style={{ height: height || '100%' }}
            data-transcript-density={density}
            data-transcript-surface={surface}
            className={cn(
                'relative flex min-h-0 flex-col overflow-hidden',
                className,
            )}
        >
            {shouldShowTranscriptHeader && (
                <div className="flex shrink-0 items-center gap-2 border-b px-4 py-3">
                    <InputGroup className="flex-1">
                        <InputGroupInput
                            size="sm"
                            type="search"
                            aria-label="Search transcript"
                            value={activeSearchTerm}
                            onChange={(event) =>
                                logic.updateSearchTerm(event.target.value)
                            }
                            onKeyDown={(event) => event.stopPropagation()}
                            onKeyUp={(event) => event.stopPropagation()}
                            placeholder="Search transcript..."
                        />
                        <InputGroupAddon>
                            <SearchIcon aria-hidden="true" />
                        </InputGroupAddon>
                    </InputGroup>
                    {(onJumpToCurrentTime || currentTime !== undefined) && (
                        <>
                            {renderExportDropdown ? (
                                <>
                                    <LazyTooltip
                                        delay={0}
                                        closeDelay={0}
                                        render={
                                            <Button
                                                onClick={
                                                    logic.toggleExportDropdown
                                                }
                                                aria-label={exportLabel}
                                                ref={setExportButtonElement}
                                                size={'icon-sm'}
                                                variant={'ghost'}
                                            >
                                                <DownloadIcon className="shrink-0" />
                                                {selectedSegmentCount > 0 ? (
                                                    <Badge
                                                        size="sm"
                                                        className="absolute -top-1 -right-1"
                                                    >
                                                        {selectedSegmentCount}
                                                    </Badge>
                                                ) : null}
                                            </Button>
                                        }
                                        disableHoverablePopup
                                        placement={'top'}
                                        offset={4}
                                        content={exportLabel}
                                    />
                                    {state.isExportDropdownOpen
                                        ? renderExportDropdown({
                                              targetRef:
                                                  state.exportButtonElement,
                                              onClose:
                                                  logic.closeExportDropdown,
                                              selectedSegments,
                                              onClearSelection:
                                                  logic.clearSegmentSelection,
                                          })
                                        : null}
                                </>
                            ) : null}
                            <LazyTooltip
                                delay={0}
                                closeDelay={0}
                                render={
                                    <Button
                                        onClick={() =>
                                            logic.jumpToCurrentTime(
                                                transcriptContainerRef,
                                            )
                                        }
                                        aria-label={
                                            'Jump to current playback time'
                                        }
                                        size={'icon-sm'}
                                        variant={'ghost'}
                                    >
                                        <TimerIcon className="shrink-0" />
                                    </Button>
                                }
                                disableHoverablePopup
                                placement={'top'}
                                offset={4}
                                content={'Jump to the current playback time'}
                            />
                            <LazyTooltip
                                delay={0}
                                closeDelay={0}
                                render={
                                    <Toggle
                                        pressed={state.isFollowAlongActive}
                                        onPressedChange={
                                            logic.toggleFollowAlong
                                        }
                                        aria-label="Follow playback"
                                        size="sm"
                                    >
                                        <PlayIcon className="shrink-0" />
                                    </Toggle>
                                }
                                disableHoverablePopup
                                placement={'top'}
                                offset={4}
                                content={
                                    state.isFollowAlongActive
                                        ? 'Stop following playback'
                                        : 'Follow playback'
                                }
                            />
                        </>
                    )}
                </div>
            )}
            <div
                ref={transcriptContainerRef}
                className={cn(
                    'relative min-h-0 flex-1 overflow-x-hidden overscroll-contain px-2 py-2',
                    isLoadingTranscript
                        ? 'overflow-y-hidden'
                        : 'overflow-y-auto',
                )}
            >
                {props.bodyStatus}
                {shouldShowTranscriptSkeleton ? (
                    <div
                        aria-hidden={'true'}
                        data-testid={'transcript-loading-skeleton'}
                        className={
                            'inset-2 overflow-hidden pointer-events-none'
                        }
                    >
                        {TRANSCRIPT_SKELETON_CHUNKS.map(
                            (widths, chunkIndex) => (
                                <div
                                    key={chunkIndex}
                                    className="flex gap-3 py-2"
                                >
                                    <Skeleton className="h-4 w-12 shrink-0" />
                                    <div className="flex flex-1 flex-col gap-2">
                                        {widths.map((width, lineIndex) => (
                                            <Skeleton
                                                key={lineIndex}
                                                className="h-4"
                                                style={{ width }}
                                            />
                                        ))}
                                    </div>
                                </div>
                            ),
                        )}
                    </div>
                ) : null}
                {showTranscript === 'error' &&
                    (props.errorState ?? (
                        <Alert variant="error">Failed to load transcript</Alert>
                    ))}
                {showTranscript === 'success' &&
                    (displayTranscript.length > 0 ? (
                        <ol className="flex flex-col gap-1">
                            {displayTranscript.map((segment) => {
                                const isItemActive =
                                    activeSegmentIndex !== -1 &&
                                    segment.offset ===
                                        clusteredTranscript[activeSegmentIndex]
                                            .offset
                                const speakerLabel =
                                    getSegmentSpeakerLabel?.(segment)
                                const isSelected = logic.isSegmentSelected(
                                    segment,
                                    state.selectedSegmentKeys,
                                )
                                return (
                                    <li
                                        key={logic.getSegmentSelectionKey(
                                            segment,
                                        )}
                                        data-selected={
                                            isItemActive || isSelected
                                                ? 'true'
                                                : undefined
                                        }
                                        className="transcript-item group relative flex items-start gap-1"
                                    >
                                        <Button
                                            // A div, not a button, so the transcript text can be selected.
                                            render={
                                                <div
                                                    role="button"
                                                    tabIndex={0}
                                                    aria-label={`Seek to ${formatTranscriptTimestamp(segment.offset)}`}
                                                />
                                            }
                                            onClick={(event) =>
                                                logic.handleSegmentClick(
                                                    event.currentTarget,
                                                    segment,
                                                )
                                            }
                                            onKeyDown={(event) =>
                                                logic.handleSegmentKeyDown(
                                                    event,
                                                    segment,
                                                )
                                            }
                                            aria-label={`Seek to ${formatTranscriptTimestamp(segment.offset)}`}
                                            aria-current={
                                                isItemActive
                                                    ? 'time'
                                                    : undefined
                                            }
                                            variant={
                                                isItemActive || isSelected
                                                    ? 'secondary'
                                                    : 'ghost'
                                            }
                                            className={cn(
                                                'h-auto min-w-0 flex-1 justify-start whitespace-normal py-2 text-start sm:h-auto',
                                                segmentLayout === 'stacked'
                                                    ? 'flex-col items-start gap-1'
                                                    : 'items-baseline gap-3',
                                            )}
                                        >
                                            {segmentLayout === 'stacked' ? (
                                                <div
                                                    className={
                                                        'flex min-w-0 items-baseline gap-2'
                                                    }
                                                >
                                                    <span
                                                        className={
                                                            'shrink-0 text-xs tabular-nums text-muted-foreground'
                                                        }
                                                    >
                                                        {formatTranscriptTimestamp(
                                                            segment.offset,
                                                        )}
                                                    </span>
                                                    {speakerLabel ? (
                                                        <span
                                                            className={
                                                                'min-w-0 truncate text-muted-foreground'
                                                            }
                                                        >
                                                            {speakerLabel}
                                                        </span>
                                                    ) : null}
                                                </div>
                                            ) : (
                                                <span
                                                    className={
                                                        'w-12 shrink-0 text-xs tabular-nums text-muted-foreground'
                                                    }
                                                >
                                                    {formatTranscriptTimestamp(
                                                        segment.offset,
                                                    )}
                                                </span>
                                            )}
                                            <span
                                                className={cn(
                                                    'min-w-0 wrap-anywhere font-normal text-foreground select-text',
                                                    segmentLayout ===
                                                        'inline' && 'flex-1',
                                                    density === 'compact'
                                                        ? 'text-xs leading-normal'
                                                        : 'text-sm leading-relaxed',
                                                )}
                                            >
                                                {renderSearchHighlightedText(
                                                    segment.text,
                                                    activeSearchTerm,
                                                )}
                                            </span>
                                        </Button>
                                        {props.onAddSegmentsAsReference ? (
                                            <div className="absolute top-1 right-1 flex items-center gap-0.5 pointer-fine:pointer-events-none pointer-fine:opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                                                <LazyTooltip
                                                    delay={0}
                                                    closeDelay={0}
                                                    render={
                                                        <span className="inline-flex">
                                                            <OverlayButton
                                                                aria-label={
                                                                    'Add as reference'
                                                                }
                                                                disabled={
                                                                    state.addReferenceState ===
                                                                    'running'
                                                                }
                                                                onPointerDown={(
                                                                    event,
                                                                ) =>
                                                                    event.stopPropagation()
                                                                }
                                                                onClick={(
                                                                    event,
                                                                ) => {
                                                                    event.stopPropagation()
                                                                    void logic.addSegmentsAsReference(
                                                                        segment,
                                                                    )
                                                                }}
                                                                size={'icon-sm'}
                                                            >
                                                                <AtSignIcon className="shrink-0" />
                                                            </OverlayButton>
                                                        </span>
                                                    }
                                                    disableHoverablePopup
                                                    placement={'top'}
                                                    offset={4}
                                                    content={'Add as reference'}
                                                />
                                                <LazyTooltip
                                                    delay={0}
                                                    closeDelay={0}
                                                    render={
                                                        <OverlayButton
                                                            aria-label={
                                                                isSelected
                                                                    ? 'Deselect transcript chunk'
                                                                    : 'Select transcript chunk'
                                                            }
                                                            aria-pressed={
                                                                isSelected
                                                            }
                                                            onPointerDown={(
                                                                event,
                                                            ) =>
                                                                event.stopPropagation()
                                                            }
                                                            onClick={(
                                                                event,
                                                            ) => {
                                                                event.stopPropagation()
                                                                logic.toggleSegmentSelection(
                                                                    segment,
                                                                )
                                                            }}
                                                            size={'icon-sm'}
                                                        >
                                                            {isSelected ? (
                                                                <CheckIcon
                                                                    role="img"
                                                                    aria-label="Selected"
                                                                />
                                                            ) : (
                                                                <PlusIcon className="shrink-0" />
                                                            )}
                                                        </OverlayButton>
                                                    }
                                                    disableHoverablePopup
                                                    placement={'top'}
                                                    offset={4}
                                                    content={
                                                        isSelected
                                                            ? 'Selected'
                                                            : 'Select'
                                                    }
                                                />
                                            </div>
                                        ) : null}
                                    </li>
                                )
                            })}
                        </ol>
                    ) : !hasTranscriptSegments && props.emptyState ? (
                        props.emptyState
                    ) : (
                        <Empty>
                            <EmptyDescription>
                                {hasTranscriptSegments
                                    ? 'No results found'
                                    : 'No transcript available'}
                            </EmptyDescription>
                        </Empty>
                    ))}
            </div>
        </div>
    )
}
function renderSearchHighlightedText(text: string, searchTerm: string) {
    return splitTextBySearchTerm(text, searchTerm).map((part, index) =>
        part.isSearchHit ? (
            <mark
                key={`${index}-hit`}
                className="rounded-sm bg-accent px-0.5 font-semibold text-accent-foreground"
            >
                {part.text}
            </mark>
        ) : (
            <Fragment key={`${index}-text`}>{part.text}</Fragment>
        ),
    )
}
