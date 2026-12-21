import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { cn } from '@/features/core/ui/coss/lib/utils'

import { Empty, EmptyDescription } from '@/features/core/ui/coss/empty'
import { MessagePanel } from '@/features/core/ui/components/message-panel'
import { AlertDescription } from '@/features/core/ui/coss/alert'
import { Alert } from '@/features/core/ui/coss/alert'
import type { FC } from 'react'
import { TranscriptDisplay } from '@/features/transcript-display/ui'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { resolveCurrentContentEntity } from '@/ui-scripts/content-entity-cache'
import type { ExtUIContextType } from '@/ui-scripts/types'
import {
    Menu,
    MenuPopup,
    MenuItem,
    MenuSeparator,
} from '@/features/core/ui/components/responsive-menu'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import type { TranscriptSegment } from '@app/common/features/transcript-display/types'
import type { ReaderSidebarContent } from '../types'
import {
    ReaderSidebarLogic,
    getTranscriptionProgressView,
} from './reader-sidebar-logic'

import {
    Progress,
    ProgressLabel,
    ProgressTrack,
    ProgressIndicator,
} from '@/features/core/ui/coss/progress'
import {
    AudioLinesIcon,
    CircleAlertIcon,
    CodeIcon,
    CoinsIcon,
    CopyIcon,
    TextIcon,
    XIcon,
} from '@/features/icons'

// The sidebar subscribes to the global state it shows, so callers do not pass it.
export interface ReaderSidebarProps extends Omit<
    ExtUIContextType,
    'globalState'
> {
    readerContent?: ReaderSidebarContent
}
export const ReaderSidebar: FC<ReaderSidebarProps> = (props) => {
    const globalState = useLogicState(props.globalLogic)
    const currentContentEntity = resolveCurrentContentEntity(globalState)
    const { logic, state } = useLogic({
        LogicClass: ReaderSidebarLogic,
        deps: {
            services: props.services,
            globalLogic: props.globalLogic,
            api: { background: props.bgModules },
            storage: {},
        },
        inputs: {
            readerContent: props.readerContent,
            currentContentEntity,
            events: props.events,
            uiCapabilities: props.uiCapabilities,
            shadowRoot: props.shadowRoot,
        },
    })
    const shouldShowTranscript =
        state.content != null && state.content.type !== 'text'
    const transcriptionProgressView =
        state.transcription != null
            ? getTranscriptionProgressView(state.transcription)
            : null

    return (
        <div
            className={cn(
                'flex flex-col h-full min-h-0 bg-background',
                undefined,
            )}
        >
            <div
                className={cn(
                    'relative flex flex-1 min-h-0 flex-col overflow-hidden',
                    undefined,
                )}
            >
                {state.content == null ? (
                    <Empty>
                        <EmptyDescription>
                            No reader content available
                        </EmptyDescription>
                    </Empty>
                ) : null}
                {shouldShowTranscript ? (
                    <TranscriptDisplay
                        transcript={state.transcript}
                        showTranscript={state.showTranscript}
                        searchTerm={state.searchTerm}
                        currentTime={state.videoTime}
                        onSearchTermChange={logic.setSearchTerm}
                        onSegmentClick={logic.handleSegmentClick}
                        onAddSegmentsAsReference={
                            logic.addTranscriptSegmentsAsReferences
                        }
                        onJumpToCurrentTime={logic.jumpToCurrentTime}
                        bodyStatus={
                            transcriptionProgressView != null ? (
                                <div
                                    role={'status'}
                                    className={cn('px-2 pb-3', undefined)}
                                >
                                    <Progress
                                        value={
                                            transcriptionProgressView.progressPercent
                                        }
                                    >
                                        <ProgressLabel>
                                            {transcriptionProgressView.label}
                                        </ProgressLabel>
                                        <ProgressTrack>
                                            <ProgressIndicator />
                                        </ProgressTrack>
                                    </Progress>
                                </div>
                            ) : undefined
                        }
                        errorState={
                            <MessagePanel
                                size="compact"
                                icon={<CircleAlertIcon className="shrink-0" />}
                                title="Transcript not loaded"
                                subtitle={
                                    state.error ??
                                    'Failed to load reader content'
                                }
                                primaryAction={{
                                    label: 'Retry',
                                    onClick: () => void logic.loadContent(),
                                }}
                            />
                        }
                        emptyState={
                            state.noCaptions != null ? (
                                <MessagePanel
                                    size="compact"
                                    icon={
                                        <AudioLinesIcon className="shrink-0" />
                                    }
                                    title="No transcript"
                                    subtitle="This video has no transcript. Generate from audio."
                                    primaryAction={{
                                        label: (
                                            <>
                                                Generate Transcript
                                                <CoinsIcon aria-hidden="true" />
                                                {state.noCaptions.costLabel}
                                            </>
                                        ),
                                        loading:
                                            state.generateTranscriptState ===
                                            'running',
                                        onClick: () =>
                                            void logic.generateTranscriptFromAudio(),
                                    }}
                                >
                                    {state.generateTranscriptError != null ? (
                                        <Alert variant={'error'}>
                                            <AlertDescription>
                                                {state.generateTranscriptError}
                                            </AlertDescription>
                                        </Alert>
                                    ) : null}
                                </MessagePanel>
                            ) : undefined
                        }
                        renderExportDropdown={({
                            targetRef,
                            onClose,
                            selectedSegments,
                            onClearSelection,
                        }) => (
                            <ReaderExportMenu
                                targetRef={targetRef}
                                onClose={onClose}
                                portalContainer={props.shadowRoot}
                                selectedSegments={selectedSegments}
                                onClearSelection={onClearSelection}
                                onCopy={logic.copyReaderContent}
                            />
                        )}
                    />
                ) : null}
                {state.content?.type === 'text' ? (
                    <ScrollArea className={'flex flex-col flex-1'}>
                        <div
                            className={
                                'p-4 text-foreground text-base whitespace-pre-wrap'
                            }
                        >
                            {state.content.text}
                        </div>
                    </ScrollArea>
                ) : null}
            </div>
        </div>
    )
}

function ReaderExportMenu({
    targetRef,
    onClose,
    portalContainer,
    selectedSegments,
    onClearSelection,
    onCopy,
}: {
    targetRef: HTMLElement | null
    onClose: () => void
    portalContainer: ReaderSidebarProps['shadowRoot']
    selectedSegments: TranscriptSegment[]
    onClearSelection: () => void
    onCopy: ReaderSidebarLogic['copyReaderContent']
}) {
    const overlay = useResponsiveOverlay({
        kind: 'menu',
        targetRef,
        onClose,
        placement: 'bottom-end',
        portalContainer,
    })
    return (
        <Menu {...overlay.rootProps} modal={false}>
            <MenuPopup
                anchor={targetRef}
                {...overlay.positionProps}
                portalProps={overlay.portalProps}
                {...overlay.popupProps}
                {...overlay.focusProps}
                {...overlay.menuPopupProps}
                aria-label="Reader export options"
                className="w-max"
            >
                {selectedSegments.length > 0 ? (
                    <>
                        <MenuItem
                            aria-label={`Clear selection of ${selectedSegments.length} sections`}
                            className="group/selection"
                            onClick={onClearSelection}
                        >
                            <span className="flex-1">
                                {selectedSegments.length} selected
                            </span>
                            <XIcon
                                aria-hidden="true"
                                className="opacity-0 group-data-highlighted/selection:opacity-80"
                            />
                        </MenuItem>
                        <MenuSeparator />
                    </>
                ) : null}
                <MenuItem
                    onClick={() => void onCopy('markdown', selectedSegments)}
                >
                    <CopyIcon aria-hidden="true" />
                    Copy Markdown
                </MenuItem>
                <MenuItem onClick={() => void onCopy('html', selectedSegments)}>
                    <CodeIcon aria-hidden="true" />
                    Copy HTML
                </MenuItem>
                <MenuItem
                    onClick={() => void onCopy('rich-text', selectedSegments)}
                >
                    <TextIcon aria-hidden="true" />
                    Copy rich text
                </MenuItem>
            </MenuPopup>
        </Menu>
    )
}
