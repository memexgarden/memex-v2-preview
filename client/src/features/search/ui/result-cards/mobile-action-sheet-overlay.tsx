import type { ComponentType, CSSProperties, MouseEvent, ReactNode } from 'react'
import type { ButtonProps } from '@/features/core/ui/coss/button'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { SourceIcon } from '@/features/icons/source-icon'
import type { IconSource } from '@/features/icons/types'
import {
    AudioLinesIcon,
    BotIcon,
    CheckIcon,
    CopyIcon,
    GlobeIcon,
    HashIcon,
    HeartIcon,
    HighlighterIcon,
    LinkIcon,
    MaximizeIcon,
    PlusIcon,
    SquarePenIcon,
    Trash2Icon,
} from '@/features/icons'
import {
    ResultCardNotesActionLabel,
    type ResultCardNotesActionProps,
} from './note-presence'

export interface MobileActionSheetPortalProps {
    portalContainer: Element | DocumentFragment
    style: CSSProperties
    onClose: () => void
    children: ReactNode
}

export interface ResultCardMobileActionSheetOverlayProps {
    portalContainer: Element | DocumentFragment
    style: CSSProperties
    onClose: () => void
    entityType: string
    shouldUseUnsavedActionMenu: boolean
    effectiveDisableActions: boolean
    shouldDisablePdfReferenceActions: boolean
    canShowNotesAction: boolean
    canShowYoutubeTranscriptAction: boolean
    canSaveForeignAnnotation: boolean
    isForeignAnnotationSaved: boolean
    isCopying: boolean
    hasCopyFeedback: boolean
    mobileCopyActionLabel: string
    shouldKeepMobileSheetOpenForCopy: boolean
    shareUrl: string | null
    nativeOpenTarget: {
        icon: IconSource
        label: string
        originalImage?: boolean
    }
    uiContext?: string
    isMultiSelected?: boolean
    notesAction: ResultCardNotesActionProps
    notesActionIcon: ReactNode
    customMobileActionItems?: ReactNode
    onRequestImageFullscreen: (event: MouseEvent) => void
    onOpenPrimary: (event: MouseEvent) => void
    onOpenExternally: (event: MouseEvent) => void
    onSaveUnsavedResult: () => void
    onAddToAi: () => void
    onOpenMobileTagPicker: () => void
    onOpenNotes: () => void
    onOpenYoutubeTranscript: (event: MouseEvent) => void
    onEdit?: () => void
    onSaveForeignAnnotation: () => void
    onDelete?: () => void
    onCopy: () => void
    onToggleSelection: () => void
    onShare: () => void
}

/**
 * Mobile action sheet for a result card. Loaded lazily so desktop and initial
 * search paint never download or construct mobile sheet controls.
 */
export function ResultCardMobileActionSheetOverlay({
    portalContainer,
    style,
    onClose,
    entityType,
    shouldUseUnsavedActionMenu,
    effectiveDisableActions,
    shouldDisablePdfReferenceActions,
    canShowNotesAction,
    canShowYoutubeTranscriptAction,
    canSaveForeignAnnotation,
    isForeignAnnotationSaved,
    isCopying,
    hasCopyFeedback,
    mobileCopyActionLabel,
    shouldKeepMobileSheetOpenForCopy,
    shareUrl,
    nativeOpenTarget,
    uiContext,
    isMultiSelected,
    notesAction,
    notesActionIcon,
    customMobileActionItems,
    MobileActionSheetPortal,
    MobileSheetButton,
    onRequestImageFullscreen,
    onOpenPrimary,
    onOpenExternally,
    onSaveUnsavedResult,
    onAddToAi,
    onOpenMobileTagPicker,
    onOpenNotes,
    onOpenYoutubeTranscript,
    onEdit,
    onSaveForeignAnnotation,
    onDelete,
    onCopy,
    onToggleSelection,
    onShare,
}: ResultCardMobileActionSheetOverlayProps & {
    MobileActionSheetPortal: ComponentType<MobileActionSheetPortalProps>
    MobileSheetButton: ComponentType<ButtonProps>
}) {
    const mobileAnnotateAction =
        entityType === 'image' ? (
            <MobileSheetButton
                onClick={onRequestImageFullscreen}
                aria-label="Show fullscreen image"
            >
                <span className="flex items-center gap-3">
                    <MaximizeIcon size="20px" className="shrink-0" />
                    <span>Show Fullscreen</span>
                </span>
            </MobileSheetButton>
        ) : (
            <MobileSheetButton onClick={onOpenPrimary}>
                <span className="flex items-center gap-3">
                    <HighlighterIcon size="20px" className="shrink-0" />
                    <span>Annotate</span>
                </span>
            </MobileSheetButton>
        )
    const mobileOpenExternallyAction =
        entityType !== 'image' && shareUrl != null ? (
            <MobileSheetButton onClick={onOpenExternally}>
                <span className="flex items-center gap-3">
                    <SourceIcon
                        icon={nativeOpenTarget.icon}
                        size="20px"
                        originalImage={nativeOpenTarget.originalImage}
                    />
                    <span>
                        {nativeOpenTarget.icon === GlobeIcon
                            ? 'Open in browser'
                            : `Open in ${nativeOpenTarget.label}`}
                    </span>
                </span>
            </MobileSheetButton>
        ) : null
    const mobileAskAction = (
        <MobileSheetButton
            onClick={shouldDisablePdfReferenceActions ? undefined : onAddToAi}
            disabled={shouldDisablePdfReferenceActions}
            title={
                shouldDisablePdfReferenceActions
                    ? "Can't be added to Ask while indexing is ongoing"
                    : undefined
            }
        >
            <span className="flex items-center gap-3">
                <BotIcon size="20px" className="shrink-0" />
                <span>Summarize & Ask</span>
            </span>
        </MobileSheetButton>
    )
    const mobileTagAction = (
        <MobileSheetButton onClick={onOpenMobileTagPicker}>
            <span className="flex items-center gap-3">
                <HashIcon size="20px" className="shrink-0" />
                <span>Tag</span>
            </span>
        </MobileSheetButton>
    )
    const mobileTranscriptAction = canShowYoutubeTranscriptAction ? (
        <MobileSheetButton onClick={onOpenYoutubeTranscript}>
            <span className="flex items-center gap-3">
                <AudioLinesIcon size="20px" className="shrink-0" />
                <span>Transcript</span>
            </span>
        </MobileSheetButton>
    ) : null
    const mobileCopyAction = (
        <MobileSheetButton
            disabled={isCopying}
            onClick={() => {
                if (!shouldKeepMobileSheetOpenForCopy) {
                    onClose()
                }
                onCopy()
            }}
        >
            <span className="flex items-center gap-3">
                {isCopying ? (
                    <Spinner className="size-5" />
                ) : hasCopyFeedback ? (
                    <CheckIcon size="20px" className="shrink-0" />
                ) : (
                    <CopyIcon size="20px" className="shrink-0" />
                )}
                <span>{mobileCopyActionLabel}</span>
            </span>
        </MobileSheetButton>
    )

    return (
        <MobileActionSheetPortal
            portalContainer={portalContainer}
            style={style}
            onClose={onClose}
        >
            {shouldUseUnsavedActionMenu ? (
                <>
                    {mobileAnnotateAction}
                    <MobileSheetButton onClick={onSaveUnsavedResult}>
                        <span className="flex items-center gap-3">
                            <HeartIcon size="20px" className="shrink-0" />
                            <span>Save</span>
                        </span>
                    </MobileSheetButton>
                    {mobileAskAction}
                    {mobileTagAction}
                    {canShowNotesAction ? (
                        <MobileSheetButton onClick={onOpenNotes}>
                            <span className="flex items-center gap-3">
                                {notesActionIcon}
                                <span>Comment</span>
                            </span>
                        </MobileSheetButton>
                    ) : null}
                    {mobileTranscriptAction}
                    {mobileOpenExternallyAction}
                    {mobileCopyAction}
                </>
            ) : (
                <>
                    {mobileAnnotateAction}
                    {!effectiveDisableActions && mobileAskAction}
                    {!effectiveDisableActions && mobileTagAction}
                    {!effectiveDisableActions && canShowNotesAction && (
                        <MobileSheetButton onClick={onOpenNotes}>
                            <span className="flex items-center gap-3">
                                {notesActionIcon}
                                <span>
                                    <ResultCardNotesActionLabel
                                        {...notesAction}
                                    />
                                </span>
                            </span>
                        </MobileSheetButton>
                    )}
                    {!effectiveDisableActions && mobileTranscriptAction}
                    {!effectiveDisableActions && onEdit != null && (
                        <MobileSheetButton
                            onClick={() => {
                                onClose()
                                onEdit()
                            }}
                        >
                            <span className="flex items-center gap-3">
                                <SquarePenIcon
                                    size="20px"
                                    className="shrink-0"
                                />
                                <span>Edit</span>
                            </span>
                        </MobileSheetButton>
                    )}
                    {canSaveForeignAnnotation && (
                        <MobileSheetButton onClick={onSaveForeignAnnotation}>
                            <span className="flex items-center gap-3">
                                {isForeignAnnotationSaved ? (
                                    <HeartIcon
                                        size="20px"
                                        className="shrink-0"
                                        fill="currentColor"
                                    />
                                ) : (
                                    <HeartIcon
                                        size="20px"
                                        className="shrink-0"
                                    />
                                )}
                                <span>
                                    {isForeignAnnotationSaved
                                        ? 'Saved'
                                        : 'Save'}
                                </span>
                            </span>
                        </MobileSheetButton>
                    )}
                    {customMobileActionItems}
                    {mobileOpenExternallyAction}
                    {!effectiveDisableActions && onDelete != null && (
                        <MobileSheetButton
                            onClick={() => {
                                onClose()
                                onDelete()
                            }}
                        >
                            <span className="flex items-center gap-3">
                                <Trash2Icon size="20px" className="shrink-0" />
                                <span>Delete</span>
                            </span>
                        </MobileSheetButton>
                    )}
                    {!effectiveDisableActions && mobileCopyAction}
                    {uiContext === 'search-results' && (
                        <MobileSheetButton
                            onClick={onToggleSelection}
                            aria-pressed={isMultiSelected}
                            data-selected={isMultiSelected}
                        >
                            <span className="flex items-center gap-3">
                                {isMultiSelected ? (
                                    <CheckIcon
                                        role="img"
                                        aria-label="Selected"
                                        aria-hidden
                                    />
                                ) : (
                                    <PlusIcon
                                        size="20px"
                                        className="shrink-0"
                                    />
                                )}
                                <span>
                                    {isMultiSelected ? 'Selected' : 'Select'}
                                </span>
                            </span>
                        </MobileSheetButton>
                    )}
                    {!effectiveDisableActions && shareUrl != null && (
                        <MobileSheetButton onClick={onShare}>
                            <span className="flex items-center gap-3">
                                <LinkIcon size="20px" className="shrink-0" />
                                <span>Share</span>
                            </span>
                        </MobileSheetButton>
                    )}
                </>
            )}
        </MobileActionSheetPortal>
    )
}
