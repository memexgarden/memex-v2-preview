import { ConfirmationDialog } from '@/features/core/ui/components/confirmation-dialog'
import { CardPanel } from '@/features/core/ui/coss/card'
import type { TaskState } from '@app/common/features/core/logic/logic'
import {
    Fragment,
    useEffect,
    type AriaRole,
    type HTMLAttributeAnchorTarget,
    type MouseEvent,
    type ReactNode,
    type RefObject,
    type SyntheticEvent,
} from 'react'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { TooltipProvider } from '@/features/core/ui/coss/tooltip'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import {
    ToggleGroup,
    ToggleGroupItem,
} from '@/features/core/ui/coss/toggle-group'
import { Input } from '@/features/core/ui/coss/input'
import { ComposerActionGroup } from '@/features/core/ui/coss/composer'
import { Textarea } from '@/features/core/ui/coss/textarea'
import { Spinner } from '@/features/core/ui/coss/spinner'
import {
    Select,
    SelectTrigger,
    SelectValue,
    SelectPopup,
    SelectItem,
} from '@/features/core/ui/components/responsive-select'
import { UserProfileIdentity } from '@/features/core/ui/components/user-profile-identity'
import { ProfileCard } from '@/features/profile-card/common-exports'
import { Group, GroupSeparator } from '@/features/core/ui/coss/group'
import { Button } from '@/features/core/ui/coss/button'
import { MobileSheetButton } from '@/features/mobile-bottom-sheet/ui/sheet-button'
import { AvatarFallback } from '@/features/core/ui/coss/avatar'
import { Avatar } from '@/features/core/ui/coss/avatar'
import { Alert } from '@/features/core/ui/coss/alert'
import { MessagePanel } from '@/features/core/ui/components/message-panel'
import { Badge } from '@/features/core/ui/coss/badge'
import { Tabs, TabsList, TabsTab } from '@/features/core/ui/coss/tabs'
import { Card } from '@/features/core/ui/coss/card'
import {
    SHARE_DROPDOWN_BASE_HEIGHT,
    SHARE_DROPDOWN_CONTENT_GAP,
    SHARE_GRANT_SEPARATOR_TITLE_HEIGHT,
    SHARE_GRANT_USER_ROW_HEIGHT,
    SHARE_GRANT_SECTION_GAP,
} from '../layout'
import {
    formatGrantRole,
    formatSharedSourceCurrentUserRole,
    getSharedSourceAccess,
    getSharedSourceTitle,
    getSharedSourceViewFavicon,
} from '../shared-source-format'
import { isSocialPostContentType } from '@app/common/features/page-interactions/utils/required-media-ready'
import { getSocialVideoPostTypeForUrl } from '@/features/media-transcription/utils/social-post-video'

import type { Content } from '@tiptap/react'
import {
    getMemexUserAvatarUrl,
    MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
} from '@/utils/user-avatar-url'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { NotesListLogic } from '../notes-list-logic'
import type {
    AnnotationRelatedAnnotationsFilter,
    NotesListSourceContext,
    NotesSidebarSection,
    NotesSourceSelection,
} from '../types'
import { type NotesListProps } from '../logic-types'
import {
    NotesListViewLogic,
    type NotesListViewLogicProps,
} from '../notes-list-view-logic'
import { NotesShareLogic } from '../notes-share-logic'
import { NotesListSyncLogic } from '../notes-list-sync-logic'
import { NotesContentEntitiesLogic } from '../notes-content-entities-logic'
import { DashboardSelectOverlay1OpenPresentationLogic } from '../dashboard-select-overlay1-open-presentation-logic'
import {
    getContentEntityDisplayTitle,
    getEquivalentContentEntityIds,
    getReferencesForCachedContentEntity,
    resolveAnnotationSourceEntity,
} from '../notes-content-cache'
import {
    NamedEntityAssociationsPanelLogic,
    type NamedEntityAssociationsPanelLogicProps,
} from '../named-entity-associations-panel-logic'
import { NoteEditorFooterLogic } from '../note-editor-footer-logic'
import { DEFAULT_NOTES_EDITOR_ID } from '../editor-ids'
import { hidesNotesTitle } from '../sidebar-header'
import { NotesSidebarHeader } from './sidebar-header'
import {
    type ExternalReferenceSearchRequest,
    MemexEditorRef,
} from '../../editor/ui'
import { MemexReferenceEmbedModeContext } from '../../editor/ui/contexts'
import {
    AnnotationEditor,
    AnnotationEditorReferenceSearchProvider,
} from '@/features/annotations/ui/annotation-editor'
import type { EditorConfirmEditOptions } from '@/features/dashboard/editor-command-types'
import { KeyDisplay } from '@/features/keyboard-shortcuts/ui/key-display'
import {
    AnnotationEntity,
    ContentEntity,
    ContentEntityReference,
} from '@app/common/features/page-interactions/types'
import {
    filterContentEntityReferences,
    getContentEntityReferenceIds,
} from '@app/common/features/page-interactions/types'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'

import { isPersistedContentEntityType } from '@app/common/features/page-interactions/content-entity-types'
import {
    Menu,
    MenuPopup,
    MenuItem,
} from '@/features/core/ui/components/responsive-menu'
type ListMenuItem = {
    id?: string
    label: ReactNode
    content?: ReactNode
    icon?: IconSource
    iconComponent?: ReactNode
    iconOriginalImage?: boolean
    ariaLabel?: string
    title?: string
    disabled?: boolean
    selected?: boolean
    testId?: string
    tooltipContent?: ReactNode
    tooltipPlacement?: import('@/features/core/ui/components/overlay').Placement
    endAdornment?: ReactNode
    role?: AriaRole
    href?: string
    target?: HTMLAttributeAnchorTarget
    rel?: string
    onClick: (event: MouseEvent<HTMLElement>) => void
}

import { AvatarGroup, AvatarGroupCount } from '@/features/core/ui/coss/avatar'
import { AccessAvatarGroups } from '@/features/core/ui/components/access-avatar-groups'

type SegmentedToggleOption<Value extends string> = {
    value: Value
    label: ReactNode
    ariaLabel: string
    icon: IconSource
}

import type { IconSource } from '@/features/icons/types'
import { SourceIcon } from '@/features/icons/source-icon'
import type {
    NamedEntityAssociation,
    NamedEntityFeedbackType,
} from '@app/common/features/named-entities/types'
import { NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID } from '@app/common/features/feature-flags'
import { useFeatureFlag } from '@/features/feature-flags/ui'
import { TagPicker } from '@/features/tag-picker/ui'
import {
    Dialog,
    DialogPopup,
    DialogHeader,
    DialogTitle,
    DialogDescription,
    DialogPanel,
    DialogFooter,
} from '@/features/core/ui/coss/dialog'
import { Field, FieldLabel } from '@/features/core/ui/coss/field'
import { useUIContext } from '@/ui-scripts/context-provider'
import {
    useUICapabilities,
    type SearchLogicDependencies,
    type SearchResultCardOverrides,
    type SearchResultEntity,
} from '@/ui-scripts/ui-capabilities'
import type { DashboardViewType } from '@/features/dashboard/utils/get-dashboard-view-state'
import { ReferenceActionTooltip } from '@/features/shared-composer/ui/reference-action-tooltip'
import {
    EditorVoiceInputControl,
    EditorVoiceInputLogic,
    type EditorVoiceInputLogicProps,
} from '@/features/voice-input/ui/editor-voice-input'
import type {
    SharedLibraryEntryLinkListItem,
    SharedLibraryEntryLinkPermission,
    SharedResourceGrantListItem,
    SharedNoteSourceListItem,
} from '@app/common/features/sharing/types'
import { buildSharedNotesReferenceKey } from '@/features/sharing/shared-notes'
import { buildSharedReadPath } from '@app/common/features/sharing/shared-link-url'

import {
    getCanonicalContentEntityId,
    resolveContentEntityByAnyId,
} from '@/ui-scripts/content-entity-cache'
import { useResolvedImageCandidate } from '@/features/image-support/ui/use-resolved-image-candidate'
import { ShareDisplayNameGateOverlay } from '@/features/user-profile/ui/share-display-name-gate'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    AtSignIcon,
    CheckIcon,
    ChevronDownIcon,
    ChevronLeftIcon,
    CircleAlertIcon,
    ClockIcon,
    CommentIcon,
    DownloadIcon,
    EyeIcon,
    LockKeyholeIcon,
    Share2Icon,
    SquarePenIcon,
    Trash2Icon,
    UsersIcon,
    XIcon,
} from '@/features/icons'

const SHARE_ERROR_HEIGHT = 56
const NOTES_LIST_RESULTS_GAP_PX = 2
const NOTES_LIST_MAX_MOUNTED_RESULT_ITEMS = 15
const MY_NOTES_LABEL = 'My Notes'
const ANNOTATION_RELATED_ANNOTATION_FILTER_OPTIONS: Array<
    SegmentedToggleOption<AnnotationRelatedAnnotationsFilter>
> = [
    {
        value: 'replies',
        label: 'Replies',
        ariaLabel: 'Show replies',
        icon: CommentIcon,
    },
    {
        value: 'quotes',
        label: 'Quotes',
        ariaLabel: 'Show quotes',
        icon: AtSignIcon,
    },
]

const NAMED_ENTITY_FEEDBACK_OPTIONS: Array<{
    type: NamedEntityFeedbackType
    label: string
}> = [
    { type: 'wrong_entity', label: 'Wrong entity' },
    { type: 'not_present', label: 'Not present in content' },
    { type: 'wrong_kind', label: 'Wrong type' },
    { type: 'duplicate_entity', label: 'Duplicate entity' },
    { type: 'other', label: 'Other' },
]
const NAMED_ENTITY_FEEDBACK_THANKS =
    'Thanks for your feedback. We will use this to improve.'

type NamedEntityFeedbackSubmitter = (params: {
    contentEntityId: string
    namedEntityId: string
    feedbackType: NamedEntityFeedbackType
    details?: string
}) => Promise<void>

function getErrorMessage(error: unknown, fallback: string): string {
    return error instanceof Error && error.message.trim().length > 0
        ? error.message
        : fallback
}

function getNamedEntityCertaintyLabel(
    certainty: NamedEntityAssociation['extractionCertainty'],
): string {
    switch (certainty) {
        case 'likely':
            return 'Likely association'
        case 'uncertain':
            return 'Uncertain association'
        case 'unlikely':
            return 'Unlikely association'
    }
}

function getNamedEntityMentionCountLabel(count: number): string {
    return `${count} ${count === 1 ? 'mention' : 'mentions'} found`
}

function isLoadedVisibleNote(note: AnnotationEntity): boolean {
    const localNoteState = note as AnnotationEntity & {
        unsaved?: boolean
        localSaveFailed?: boolean
    }

    return (
        localNoteState.unsaved !== true ||
        localNoteState.localSaveFailed === true
    )
}

function getShareDropdownHeight(userCount: number, hasError = false): number {
    if (userCount === 0) {
        return SHARE_DROPDOWN_BASE_HEIGHT + (hasError ? SHARE_ERROR_HEIGHT : 0)
    }

    return (
        SHARE_DROPDOWN_BASE_HEIGHT +
        SHARE_DROPDOWN_CONTENT_GAP +
        SHARE_GRANT_SEPARATOR_TITLE_HEIGHT +
        SHARE_GRANT_SECTION_GAP +
        SHARE_GRANT_USER_ROW_HEIGHT * userCount +
        SHARE_GRANT_SECTION_GAP * Math.max(0, userCount - 1) +
        (hasError ? SHARE_ERROR_HEIGHT : 0)
    )
}

export interface Props {
    title?: string
    contentEntityId: string
    headerVariant?: 'default' | 'sidebar'
    displayContext?: SearchLogicDependencies['displayContext']
    dashboardViewType?: DashboardViewType
    initialEditNoteId?: string
    forceLoadRequestKey?: number
    initialEditRequestKey?: number
    initialNewNoteContent?: Content
    initialNewNoteContentRequestKey?: number
    canNavigateBack?: boolean
    initialSidebarSection?: NotesSidebarSection
    onNavigateBack?: () => void
    sourceContext?: NotesListSourceContext
    onSourceContextChange?: (sourceContext?: NotesListSourceContext) => void
    onOpenNestedNotes?: (
        contentEntityId: string,
        sourceContext?: NotesListSourceContext,
    ) => void
    onReferenceSearchStateChange?: (
        request: ExternalReferenceSearchRequest | null,
    ) => void
    namedEntityAssociations?: NamedEntityAssociation[]
    onSubmitNamedEntityFeedback?: NamedEntityFeedbackSubmitter
    renderMode?: 'default' | 'single-note-card'
}

export interface NotesSidebarSurfaceProps {
    title?: string
    contentEntityId: string
    initialEditNoteId?: string
    forceLoadRequestKey?: number
    initialEditRequestKey?: number
    initialNewNoteContent?: Content
    initialNewNoteContentRequestKey?: number
    canNavigateBack?: boolean
    initialSidebarSection?: NotesSidebarSection
    dashboardViewType?: DashboardViewType
    onNavigateBack?: () => void
    sourceContext?: NotesListSourceContext
    onSourceContextChange?: (sourceContext?: NotesListSourceContext) => void
    onOpenNestedNotes?: (
        contentEntityId: string,
        sourceContext?: NotesListSourceContext,
    ) => void
    onReferenceSearchStateChange?: (
        request: ExternalReferenceSearchRequest | null,
    ) => void
}

export const NotesSidebarSurface = (props: NotesSidebarSurfaceProps) => (
    <NotesList
        contentEntityId={props.contentEntityId}
        title={props.title}
        headerVariant="sidebar"
        displayContext="sidebar"
        initialEditNoteId={props.initialEditNoteId}
        forceLoadRequestKey={props.forceLoadRequestKey}
        initialEditRequestKey={props.initialEditRequestKey}
        initialNewNoteContent={props.initialNewNoteContent}
        initialNewNoteContentRequestKey={props.initialNewNoteContentRequestKey}
        initialSidebarSection={props.initialSidebarSection}
        sourceContext={props.sourceContext}
        dashboardViewType={props.dashboardViewType}
        canNavigateBack={props.canNavigateBack}
        onNavigateBack={props.onNavigateBack}
        onSourceContextChange={props.onSourceContextChange}
        onOpenNestedNotes={props.onOpenNestedNotes}
        onReferenceSearchStateChange={props.onReferenceSearchStateChange}
    />
)

const NoteEditorFooter = ({
    id,
    logic,
    editorRef,
    isTagPickerOpen,
    onOpenReferenceSearch,
    onAddYoutubeTimestamp,
    onCancel,
    onSave,
}: {
    id?: string
    logic: NotesListLogic
    editorRef: RefObject<MemexEditorRef | null>
    isTagPickerOpen: boolean
    onOpenReferenceSearch: () => void
    onAddYoutubeTimestamp?: () => void
    onCancel: () => void
    onSave?: (options?: EditorConfirmEditOptions) => void
}) => {
    const { services, bgModules, globalLogic } = useUIContext()
    const { logic: footerLogic, state: footerState } = useLogic({
        LogicClass: NoteEditorFooterLogic,
        deps: {},
    })
    const { addContextButtonRef } = footerLogic
    const ownedLogicInputs4: EditorVoiceInputLogicProps = {
        voiceCaptureService: services.voiceCapture,
        mediaTranscription: bgModules.mediaTranscription,
        browserFile: services.browserFile,
        editorRef,
        modelSelection: { kind: 'auto' },
    }
    const { logic: voiceInputLogic, state: voiceInput } = useLogic({
        LogicClass: EditorVoiceInputLogic,
        deps: { globalReader: globalLogic.reader, bgModules },
        inputs: ownedLogicInputs4,
    })

    if (voiceInput.isExpanded) {
        return (
            <div
                data-feature-part="NoteEditorVoiceInputSlot"
                className="flex items-center justify-end flex-1 min-w-0"
            >
                <EditorVoiceInputControl
                    logic={voiceInput}
                    voiceInputLogic={voiceInputLogic}
                />
            </div>
        )
    }

    return (
        <>
            <ComposerActionGroup data-feature-part="LeftSide">
                <LazyTooltip
                    render={
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            ref={addContextButtonRef}
                            onClick={onOpenReferenceSearch}
                            aria-label="Add reference"
                        >
                            <AtSignIcon size="16px" className="shrink-0" />
                        </Button>
                    }
                    side="top"
                    align="center"
                    sideOffset={4}
                    content={<ReferenceActionTooltip />}
                />
                <EditorVoiceInputControl
                    logic={voiceInput}
                    voiceInputLogic={voiceInputLogic}
                    triggerSize="sm"
                    triggerTooltip="Dictate annotation"
                />
                {onAddYoutubeTimestamp ? (
                    <LazyTooltip
                        render={
                            <Button
                                variant="ghost"
                                onClick={onAddYoutubeTimestamp}
                                size="icon-sm"
                                aria-label="Add current video timestamp"
                            >
                                <ClockIcon size="16px" className="shrink-0" />
                            </Button>
                        }
                        side="left"
                        align="center"
                        sideOffset={4}
                        content={'Add current video timestamp'}
                    />
                ) : null}
                {/* <ButtonComponent
                    type="tertiary"
                    size="sm"
                    buttonRef={footerLogic.setAddTagButtonElement}
                    onClick={() => logic.setTagPickerOpen(id ?? 'new', true)}
                    icon="hashtag"
                    padding="0"
                    tooltip="Reference tags to include all content tagged with them"
                /> */}
                {isTagPickerOpen && (
                    <TagPicker
                        targetRef={footerState.addTagButtonElement}
                        onSelect={(tag) =>
                            logic.handleTagSelect(id ?? 'new', tag)
                        }
                        onEscape={() =>
                            logic.setTagPickerOpen(id ?? 'new', false)
                        }
                        placement="left-start"
                        displayContext="editorFooter"
                        contentIds={[id ?? 'new']}
                    />
                )}
            </ComposerActionGroup>
            <ComposerActionGroup align="end" data-feature-part="RightSide">
                {id && (
                    <LazyTooltip
                        render={
                            <Button
                                variant="ghost"
                                onClick={() => {
                                    logic.deleteNote(id)
                                }}
                                size="icon-sm"
                                aria-label="Delete Note"
                            >
                                <Trash2Icon size="16px" className="shrink-0" />
                            </Button>
                        }
                        side="left"
                        align="center"
                        sideOffset={4}
                        content={'Delete Note'}
                    />
                )}
                <LazyTooltip
                    render={
                        <Button
                            variant="ghost"
                            onClick={onCancel}
                            size="icon-sm"
                            aria-label="Cancel Edit"
                        >
                            <XIcon size="16px" className="shrink-0" />
                        </Button>
                    }
                    side="bottom"
                    align="center"
                    sideOffset={4}
                    content={'Cancel Edit'}
                />
                <LazyTooltip
                    render={
                        <Button
                            aria-label="Save note"
                            variant="default"
                            onClick={() => {
                                if (onSave) {
                                    onSave()
                                } else {
                                    void logic.saveNote({ id })
                                }
                            }}
                            size="icon"
                        >
                            <CheckIcon size="16px" className="shrink-0" />
                        </Button>
                    }
                    side="left"
                    align="center"
                    sideOffset={4}
                    content={<SaveAnnotationTooltip />}
                />
            </ComposerActionGroup>
        </>
    )
}

const SaveAnnotationTooltip = () => (
    <div
        data-feature-part="SaveAnnotationTooltipStack"
        className="flex w-max flex-col gap-1.5 whitespace-nowrap"
    >
        <div
            data-feature-part="SaveAnnotationTooltipTitle"
            className="flex items-center gap-1.5"
        >
            <KeyDisplay keys={['cmd', 'Enter']} />
            <span>to save</span>
        </div>
        <div
            data-feature-part="SaveAnnotationTooltipSubtitle"
            className="flex items-center gap-1.5"
        >
            <span>+</span>
            <KeyDisplay keys={['Shift']} />
            <span>to save as private</span>
        </div>
    </div>
)

const NotePrivacyDesktopAction = ({
    note,
    logic,
}: {
    note: AnnotationEntity
    logic: NotesListLogic
}) => {
    const isPrivate = note.private === true
    const segmentedOptions1: {
        value: 'private' | 'shared'
        ariaLabel: string
        label?: ReactNode
        icon?: IconSource
        tooltip?: ReactNode
    }[] = [
        {
            value: 'private',
            icon: LockKeyholeIcon,
            ariaLabel: 'Private note',
            tooltip: 'Make Private',
        },
        {
            value: 'shared',
            icon: UsersIcon,
            ariaLabel: 'Shared note',
            tooltip: 'Make available on shared page links and shared searches',
        },
    ]
    return (
        <div
            role="presentation"
            data-feature-part="NotePrivacyToggleContainer"
            className="flex"
            onClick={(event) => {
                event.stopPropagation()
            }}
        >
            <TooltipProvider>
                <ToggleGroup
                    value={[isPrivate ? 'private' : 'shared']}
                    aria-label={'Note privacy'}
                    data-feature-part={'NotePrivacyToggle'}
                    onValueChange={(values) =>
                        logic.applyNotePrivacyToggleValue(note, values[0])
                    }
                    className={'flex-none'}
                >
                    {' '}
                    {segmentedOptions1.map((option) => (
                        <LazyTooltip
                            key={option.value}
                            render={
                                <ToggleGroupItem
                                    value={option.value}
                                    aria-label={option.ariaLabel}
                                    onMouseDown={(event) =>
                                        event.preventDefault()
                                    }
                                />
                            }
                            disabled={!option.tooltip}
                            side="top"
                            align="center"
                            sideOffset={4}
                            content={option.tooltip}
                        >
                            {option.icon ? (
                                <SourceIcon icon={option.icon} />
                            ) : null}
                            {null}
                        </LazyTooltip>
                    ))}
                </ToggleGroup>
            </TooltipProvider>
        </div>
    )
}

const NotePrivacyMobileAction = ({
    note,
    logic,
}: {
    note: AnnotationEntity
    logic: NotesListLogic
}) => {
    const isPrivate = note.private === true
    const icon = isPrivate ? LockKeyholeIcon : UsersIcon
    const label = isPrivate
        ? 'Make available on shared page links and shared searches'
        : 'Make Private'
    return (
        <MobileSheetButton
            onClick={() => {
                void logic.setNotePrivate(note.id, !isPrivate)
            }}
        >
            <SourceIcon icon={icon} size="20px" />
            <span>{label}</span>
        </MobileSheetButton>
    )
}

const EmptyNotesPlaceholder = () => (
    <MessagePanel
        size="compact"
        icon={<CommentIcon />}
        title="No notes yet"
        subtitle="Start typing above to add your first note"
    />
)

function getSharedSourceOptionTitle(source: SharedNoteSourceListItem) {
    const title = getSharedSourceTitle(source)
    if (source.resourceType !== 'view') {
        return title
    }

    const favicon = getSharedSourceViewFavicon(source)
    return (
        <span
            data-feature-part="SourceDropdownViewTitle"
            className="inline-flex items-center gap-1 min-w-0"
        >
            <span
                data-feature-part="SourceDropdownViewIcon"
                className="inline-flex items-center justify-center w-4.5 min-w-4.5 h-4.5"
                aria-hidden="true"
            >
                {favicon ?? <EyeIcon size="16px" className="shrink-0" />}
            </span>
            <span
                data-feature-part="SourceDropdownViewTitleText"
                className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"
            >
                {title}
            </span>
        </span>
    )
}

function isAnnotationOwnedByCurrentUser(
    note: AnnotationEntity,
    currentUserId?: string,
): boolean {
    return currentUserId != null && note.user_id === currentUserId
}

function hideBrokenAvatar(event: SyntheticEvent<HTMLImageElement>) {
    event.currentTarget.hidden = true
}

function showLoadedAvatar(event: SyntheticEvent<HTMLImageElement>) {
    event.currentTarget.hidden = false
}

function useMemexUserAvatarSrc(userId: string): string | undefined {
    const context = useUIContext()
    const { resolvedSrc } = useResolvedImageCandidate(
        getMemexUserAvatarUrl(userId, context.services.runtimeConfig),
        {
            maxAgeMs: MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
        },
    )

    return resolvedSrc
}

const ShareGrantCachedAvatar = ({ userId }: { userId: string }) => {
    const avatarSrc = useMemexUserAvatarSrc(userId)
    if (!avatarSrc) {
        return null
    }

    return (
        <img
            data-feature-part="ShareGrantAvatar"
            className="size-7 object-cover absolute inset-0"
            src={avatarSrc}
            alt=""
            onLoad={showLoadedAvatar}
            onError={hideBrokenAvatar}
        />
    )
}

const NoteAuthorCachedIdentity = (props: {
    userId: string
    cache: Record<string, PublicUserProfile>
    fallbackName: string
    requestProfile: (userId: string) => Promise<PublicUserProfile | null>
}) => {
    const avatarSrc = useMemexUserAvatarSrc(props.userId)
    const { SourceIcon } = useUICapabilities().icons

    return (
        <UserProfileIdentity
            data-feature-part="NoteAuthorIdentity"
            className="inline-flex items-center justify-center self-start w-fit max-w-full mt-3 ml-3"
            userId={props.userId}
            cache={props.cache}
            fallbackName={props.fallbackName}
            avatarSrc={avatarSrc}
            useDefaultAvatarSrc={false}
            avatarFallbackTestId="note-author-avatar-fallback"
            componentsToShow={['avatar', 'displayName']}
            enablePopup
            renderProfileCard={(profile) => (
                <ProfileCard {...profile} SourceIcon={SourceIcon} />
            )}
            requestProfile={props.requestProfile}
            placement="bottom-start"
        />
    )
}

const CachedUserProfileAvatar = (props: {
    userId: string
    cache: Record<string, PublicUserProfile>
    fallbackName: string
    requestProfile: (userId: string) => Promise<PublicUserProfile | null>
    title?: string
    testId?: string
    avatarFallbackTestId?: string
}) => {
    const avatarSrc = useMemexUserAvatarSrc(props.userId)
    const { SourceIcon } = useUICapabilities().icons

    return (
        <UserProfileIdentity
            data-feature-part="SourceDropdownAvatarIdentity"
            className="flex-none"
            userId={props.userId}
            cache={props.cache}
            fallbackName={props.fallbackName}
            avatarSrc={avatarSrc}
            useDefaultAvatarSrc={false}
            avatarFallbackTestId={props.avatarFallbackTestId}
            componentsToShow={['avatar']}
            enablePopup
            renderProfileCard={(profile) => (
                <ProfileCard {...profile} SourceIcon={SourceIcon} />
            )}
            requestProfile={props.requestProfile}
            placement="bottom-start"
            title={props.title}
            data-testid={props.testId}
        />
    )
}

const ShareDropdownOverlayContent = ({
    shareState,
    shareLink,
    shareError,
    sharePermission,
    shareTitleInput,
    shareGrants,
    isShareInviteCopied,
    isShareInviteRoleMenuOpen,
    isSharePermissionSaving,
    isShareTitleSaving,
    removingGrantUserId,
    shareInviteRoleButtonElement,
    setShareInviteRoleButtonElement,
    portalContainer,
    setShareTitleInput,
    setShareInviteRoleMenuOpen,
    shareLogic,
}: {
    shareState: 'idle' | 'running' | 'success' | 'error'
    shareLink: SharedLibraryEntryLinkListItem | null
    shareError: string | null
    sharePermission: SharedLibraryEntryLinkPermission
    shareTitleInput: string
    shareGrants: SharedResourceGrantListItem[]
    isShareInviteCopied: boolean
    isShareInviteRoleMenuOpen: boolean
    isSharePermissionSaving: boolean
    isShareTitleSaving: boolean
    removingGrantUserId: string | null
    shareInviteRoleButtonElement: HTMLButtonElement | null
    setShareInviteRoleButtonElement: (element: HTMLButtonElement | null) => void
    portalContainer?: HTMLElement | ShadowRoot
    setShareTitleInput: (value: string) => void
    setShareInviteRoleMenuOpen: (isOpen: boolean) => void
    shareLogic: NotesShareLogic
}) => {
    const inviteRoleOverlay = useResponsiveOverlay({
        kind: 'menu',
        isOpen:
            sharePermission === 'invite_required' && isShareInviteRoleMenuOpen,
        targetRef: shareInviteRoleButtonElement,
        placement: 'bottom-end',
        portalContainer,
        onClose: () => setShareInviteRoleMenuOpen(false),
    })
    const { logic: presentationLogic1, state: presentationState1 } = useLogic({
        LogicClass: DashboardSelectOverlay1OpenPresentationLogic,
        deps: { selectOverlay1Open: false },
    })
    const selectOverlay1Open = presentationState1.selectOverlay1Open
    const selectOverlay1SetOpen = presentationLogic1.setSelectOverlay1Open
    const selectOverlay1 = useResponsiveOverlay({
        kind: 'select',
        isOpen: selectOverlay1Open,
        portalContainer,
        onClose: () => selectOverlay1SetOpen(false),
    })
    const shareDropdownHeight =
        shareState === 'running'
            ? SHARE_DROPDOWN_BASE_HEIGHT
            : getShareDropdownHeight(shareGrants.length, shareError != null)

    const content = (
        <div
            data-feature-part="ShareDropdownContent"
            className="flex flex-col h-37.5 p-3 overflow-hidden"
            data-testid="notes-share-dropdown"
        >
            <>
                {shareState === 'running' ? (
                    <div
                        data-feature-part="ShareDropdownLoading"
                        className="flex flex-1 items-center justify-center min-h-full"
                        key="loading"
                        data-testid="notes-share-loading"
                    >
                        <Spinner role="status" aria-label="Loading" />
                    </div>
                ) : shareState === 'error' ? (
                    <div
                        data-feature-part="ShareDropdownAnimatedStack"
                        className="flex flex-col gap-3"
                        key="error"
                    >
                        <Alert data-feature-part="ShareDropdownErrorText">
                            {shareError ??
                                'Failed to create shared viewer link'}
                        </Alert>
                    </div>
                ) : (
                    <div
                        data-feature-part="ShareDropdownAnimatedStack"
                        className="flex flex-col gap-3"
                        key="content"
                    >
                        <div
                            data-feature-part="ShareDropdownAnimatedItem"
                            className="min-w-0"
                        >
                            <div
                                data-feature-part="ShareAccessSetting"
                                className="flex items-center justify-between gap-2"
                            >
                                <span data-feature-part="ShareAccessSettingLabel">
                                    Anyone with link
                                </span>
                                <Select<string | number>
                                    {...selectOverlay1.rootProps}
                                    {...selectOverlay1.modalProps}
                                    open={selectOverlay1Open}
                                    onOpenChange={(open, details) => {
                                        if (open) selectOverlay1SetOpen(open)
                                        else
                                            selectOverlay1.rootProps.onOpenChange(
                                                open,
                                                details,
                                            )
                                    }}
                                    value={
                                        sharePermission ??
                                        [
                                            {
                                                value: 'read',
                                                label: 'Can view',
                                            },
                                            {
                                                value: 'collaborate',
                                                label: 'Can collaborate',
                                            },
                                            {
                                                value: 'invite_required',
                                                label: 'Needs invite',
                                            },
                                        ][0]?.value ??
                                        null
                                    }
                                    items={[
                                        {
                                            value: 'read',
                                            label: 'Can view',
                                        },
                                        {
                                            value: 'collaborate',
                                            label: 'Can collaborate',
                                        },
                                        {
                                            value: 'invite_required',
                                            label: 'Needs invite',
                                        },
                                    ]}
                                    onValueChange={(
                                        value: string | number | null,
                                    ) =>
                                        shareLogic.selectSharePermission(value)
                                    }
                                    disabled={
                                        !shareLink || isSharePermissionSaving
                                    }
                                >
                                    <div
                                        data-feature-part="ShareAccessSelect"
                                        className="shrink-0 basis-37 w-37"
                                    >
                                        <SelectTrigger
                                            aria-label={
                                                'Anyone with link access'
                                            }
                                            aria-labelledby={undefined}
                                            size="sm"
                                        >
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectPopup
                                            aria-label="Anyone with link"
                                            {...selectOverlay1.positionProps}
                                            portalProps={
                                                selectOverlay1.portalProps
                                            }
                                            {...selectOverlay1.popupProps}
                                            {...selectOverlay1.focusProps}
                                            alignItemWithTrigger={false}
                                        >
                                            {[
                                                {
                                                    value: 'read',
                                                    label: 'Can view',
                                                },
                                                {
                                                    value: 'collaborate',
                                                    label: 'Can collaborate',
                                                },
                                                {
                                                    value: 'invite_required',
                                                    label: 'Needs invite',
                                                },
                                            ].map((option) => (
                                                <SelectItem
                                                    key={option.value}
                                                    value={option.value}
                                                    disabled={
                                                        'disabled' in option &&
                                                        option.disabled === true
                                                    }
                                                >
                                                    {option.label}
                                                </SelectItem>
                                            ))}
                                        </SelectPopup>
                                    </div>
                                </Select>
                            </div>
                        </div>
                        <div
                            data-feature-part="ShareDropdownAnimatedItem"
                            className="min-w-0"
                        >
                            <Group>
                                <Button
                                    size="sm"
                                    aria-expanded={
                                        sharePermission === 'invite_required'
                                            ? isShareInviteRoleMenuOpen
                                            : undefined
                                    }
                                    onClick={
                                        shareLogic.toggleInviteRoleMenuOrCopyLink
                                    }
                                    variant="default"
                                    disabled={
                                        !shareLink || isSharePermissionSaving
                                    }
                                >
                                    {isShareInviteCopied
                                        ? 'Copied'
                                        : sharePermission === 'invite_required'
                                          ? 'Copy Invite'
                                          : 'Copy Link'}
                                </Button>
                                {sharePermission === 'invite_required' ? (
                                    <Button
                                        variant="default"
                                        size="icon-sm"
                                        disabled={
                                            !shareLink ||
                                            isSharePermissionSaving
                                        }
                                        aria-label="Choose invite access"
                                        aria-expanded={
                                            isShareInviteRoleMenuOpen
                                        }
                                        ref={setShareInviteRoleButtonElement}
                                        onClick={() =>
                                            setShareInviteRoleMenuOpen(
                                                !isShareInviteRoleMenuOpen,
                                            )
                                        }
                                    >
                                        <ChevronDownIcon className="shrink-0" />
                                    </Button>
                                ) : null}
                            </Group>
                            {sharePermission === 'invite_required' &&
                            isShareInviteRoleMenuOpen &&
                            shareInviteRoleButtonElement ? (
                                <Menu
                                    {...inviteRoleOverlay.rootProps}
                                    modal={false}
                                >
                                    <MenuPopup
                                        anchor={shareInviteRoleButtonElement}
                                        aria-label="Choose invite access"
                                        {...inviteRoleOverlay.positionProps}
                                        portalProps={
                                            inviteRoleOverlay.portalProps
                                        }
                                        {...inviteRoleOverlay.popupProps}
                                        {...inviteRoleOverlay.focusProps}
                                        {...inviteRoleOverlay.menuPopupProps}
                                    >
                                        {[
                                            {
                                                id: 'read',
                                                label: 'Read access',
                                                action: () => {
                                                    setShareInviteRoleMenuOpen(
                                                        false,
                                                    )
                                                    void shareLogic.copyShareInviteLink(
                                                        'read',
                                                    )
                                                },
                                            },
                                            {
                                                id: 'collaborate',
                                                label: 'Collaborate access',
                                                action: () => {
                                                    setShareInviteRoleMenuOpen(
                                                        false,
                                                    )
                                                    void shareLogic.copyShareInviteLink(
                                                        'collaborate',
                                                    )
                                                },
                                            },
                                        ].map((item) => (
                                            <MenuItem
                                                key={item.id}
                                                closeOnClick={false}
                                                onClick={item.action}
                                            >
                                                {item.label}
                                            </MenuItem>
                                        ))}
                                    </MenuPopup>
                                </Menu>
                            ) : null}
                        </div>
                        <div
                            data-feature-part="ShareDropdownAnimatedItem"
                            className="min-w-0"
                        >
                            <Input
                                data-feature-part="ShareTitleField"
                                className="w-full"
                                value={shareTitleInput}
                                placeholder="Optional link title"
                                aria-label="Optional link title"
                                size="sm"
                                disabled={!shareLink || isShareTitleSaving}
                                onChange={(event) =>
                                    setShareTitleInput(event.target.value)
                                }
                                onKeyDown={shareLogic.handleShareTitleKeyDown}
                                onBlur={() => {
                                    void shareLogic.saveShareTitle(
                                        shareTitleInput,
                                    )
                                }}
                            />
                        </div>
                        {shareError ? (
                            <div
                                data-feature-part="ShareDropdownAnimatedItem"
                                className="min-w-0"
                            >
                                <Alert data-feature-part="ShareDropdownErrorText">
                                    {shareError}
                                </Alert>
                            </div>
                        ) : null}
                        {shareGrants.length > 0 ? (
                            <div
                                data-feature-part="ShareGrantSection"
                                className="flex flex-col gap-1"
                            >
                                <div
                                    data-feature-part="ShareGrantSectionTitle"
                                    className="flex items-center gap-1 text-foreground min-h-5"
                                >
                                    <span data-feature-part="ShareGrantTitleText">
                                        Available to
                                    </span>
                                    <span data-feature-part="ShareGrantCount">
                                        {shareGrants.length}
                                    </span>
                                </div>
                                <div
                                    data-feature-part="ShareGrantList"
                                    className="flex flex-col gap-1"
                                >
                                    {shareGrants.map((grant) => (
                                        <div
                                            data-feature-part="ShareGrantRow"
                                            className="flex items-center gap-2 min-h-8"
                                            key={grant.userId}
                                        >
                                            <Avatar
                                                data-feature-part="ShareGrantAvatarFrame"
                                                className="w-7 h-7 shrink-0 relative overflow-hidden"
                                            >
                                                <AvatarFallback
                                                    data-feature-part="ShareGrantAvatarFallback"
                                                    className="absolute inset-0 w-7 h-7 flex items-center justify-center"
                                                >
                                                    {' '}
                                                    {grant.profile?.name
                                                        ?.trim()
                                                        ?.slice(0, 2) ||
                                                        grant.name
                                                            ?.trim()
                                                            ?.slice(0, 2) ||
                                                        'AU'}
                                                </AvatarFallback>
                                                <ShareGrantCachedAvatar
                                                    userId={grant.userId}
                                                />
                                            </Avatar>
                                            <div
                                                data-feature-part="ShareGrantIdentity"
                                                className="min-w-0 flex-1"
                                            >
                                                <div
                                                    data-feature-part="ShareGrantName"
                                                    className="overflow-hidden text-ellipsis"
                                                >
                                                    {grant.profile?.name?.trim() ||
                                                        grant.name?.trim() ||
                                                        'Anonymous User'}
                                                </div>
                                            </div>
                                            <span
                                                data-feature-part="ShareGrantRole"
                                                className="shrink-0"
                                            >
                                                {formatGrantRole(grant.role)}
                                            </span>
                                            <Button
                                                data-feature-part="ShareGrantRemoveButton"
                                                variant="ghost"
                                                size="icon-sm"
                                                className="shrink-0"
                                                aria-label={`Remove ${grant.profile?.name?.trim() || grant.name?.trim() || 'user'}`}
                                                disabled={
                                                    removingGrantUserId ===
                                                    grant.userId
                                                }
                                                onClick={() => {
                                                    void shareLogic.removeShareGrant(
                                                        grant,
                                                    )
                                                }}
                                            >
                                                <XIcon
                                                    size="16px"
                                                    className="shrink-0"
                                                />
                                            </Button>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ) : null}
                    </div>
                )}
            </>
        </div>
    )
    return content
}

const SourceParticipantAvatars = ({
    source,
    publicUserProfilesById,
    requestProfile,
}: {
    source: SharedNoteSourceListItem
    publicUserProfilesById: Record<string, PublicUserProfile>
    requestProfile: (userId: string) => Promise<PublicUserProfile | null>
}) => {
    const participants = source.participants.slice(0, 3)
    const extraCount = Math.max(
        0,
        source.participants.length - participants.length,
    )

    return (
        <AvatarGroup
            data-feature-part="SourceAvatarStack"
            className="flex-none"
        >
            {participants.map((participant) => {
                const cachedParticipant =
                    publicUserProfilesById[participant.userId] ??
                    participant.profile
                const displayName = cachedParticipant?.name ?? undefined
                const participantCache = cachedParticipant
                    ? {
                          ...publicUserProfilesById,
                          [participant.userId]: cachedParticipant,
                      }
                    : publicUserProfilesById

                return (
                    <UserProfileIdentity
                        data-feature-part="SourceParticipantIdentity"
                        className="inline-flex flex-none"
                        key={participant.userId}
                        userId={participant.userId}
                        cache={participantCache}
                        fallbackName={displayName ?? participant.name}
                        componentsToShow={['avatar']}
                        useDefaultAvatarSrc={false}
                        requestProfile={requestProfile}
                        title={displayName ?? participant.name ?? undefined}
                        data-testid={`notes-source-participant-avatar-${participant.userId}`}
                    />
                )
            })}
            {extraCount > 0 && (
                <AvatarGroupCount
                    data-feature-part="SourceParticipantExtra"
                    aria-label={`${extraCount} more participants`}
                >
                    +{extraCount}
                </AvatarGroupCount>
            )}
        </AvatarGroup>
    )
}

function getDisplayedNoteReferences(params: {
    references?: ContentEntityReference[]
    isAnnotationRepliesMode: boolean
    annotationRelatedAnnotationsFilter: AnnotationRelatedAnnotationsFilter
}): ContentEntityReference[] {
    const references = params.references ?? []
    return filterContentEntityReferences(references, (reference) =>
        params.isAnnotationRepliesMode
            ? reference.type ===
              (params.annotationRelatedAnnotationsFilter === 'replies'
                  ? 'reply'
                  : 'quote')
            : reference.type !== 'reply',
    )
}

function getReferencesForSelectedNotesSource(params: {
    rootReferences?: ContentEntityReference[]
    selectedSharedResourceId?: string
    selectedSharedSource?: SharedNoteSourceListItem
    isAnnotationRepliesMode: boolean
    contentEntities: Record<string, ContentEntity>
}): ContentEntityReference[] {
    const rootReferences = params.rootReferences ?? []

    if (params.isAnnotationRepliesMode) {
        return rootReferences
    }

    if (!params.selectedSharedResourceId) {
        return rootReferences
    }

    const sharedSourceAuthorUserIds = params.selectedSharedSource
        ? getSharedSourceAuthorUserIds(params.selectedSharedSource)
        : null

    const selectedSharedResourceId = params.selectedSharedResourceId
    return rootReferences.filter(
        (reference) =>
            reference.sharedResourceIds?.includes(selectedSharedResourceId) ||
            isReferenceAuthoredBySharedSourceWriter({
                reference,
                contentEntities: params.contentEntities,
                sharedSourceAuthorUserIds,
            }),
    )
}

function isReferenceAuthoredBySharedSourceWriter(params: {
    reference: ContentEntityReference
    contentEntities: Record<string, ContentEntity>
    sharedSourceAuthorUserIds: Set<string> | null
}): boolean {
    if (params.sharedSourceAuthorUserIds == null) {
        return false
    }

    const contentEntity = resolveContentEntityByAnyId(
        { contentEntities: params.contentEntities },
        params.reference.id,
    )

    return (
        contentEntity?.type === 'annotation' &&
        contentEntity.user_id != null &&
        params.sharedSourceAuthorUserIds.has(contentEntity.user_id)
    )
}

function getNotesSourceCountsFromReferences(params: {
    references: ContentEntityReference[]
    sharedSources: SharedNoteSourceListItem[]
    contentEntities: Record<string, ContentEntity>
    currentUserId?: string
}): {
    myNotesCount: number
    sharedNotesCountByResourceId: Record<string, number>
} {
    const sharedNotesCountByResourceId = Object.fromEntries(
        params.sharedSources.map((source) => [source.sharedResourceId, 0]),
    ) as Record<string, number>
    let myNotesCount = 0

    for (const reference of params.references) {
        const contentEntity = resolveContentEntityByAnyId(
            { contentEntities: params.contentEntities },
            reference.id,
        )
        const entityType = reference.entityType ?? contentEntity?.type

        if (entityType !== 'annotation') {
            continue
        }

        let sharedResourceIds = reference.sharedResourceIds ?? []
        if (
            sharedResourceIds.length === 0 &&
            reference.entityType === 'annotation' &&
            params.currentUserId == null
        ) {
            myNotesCount += 1
        }

        if (
            sharedResourceIds.length === 0 &&
            contentEntity?.type === 'annotation'
        ) {
            const inferredSharedResourceIds = params.sharedSources
                .filter(
                    (source) =>
                        source.ownerUserId === contentEntity.user_id ||
                        source.participants.some(
                            (participant) =>
                                participant.userId === contentEntity.user_id &&
                                (participant.role === 'owner' ||
                                    participant.role === 'writer'),
                        ),
                )
                .map((source) => source.sharedResourceId)

            sharedResourceIds = inferredSharedResourceIds
        }

        if (
            contentEntity?.type === 'annotation' &&
            isAnnotationOwnedByCurrentUser(contentEntity, params.currentUserId)
        ) {
            myNotesCount += 1
        }

        for (const sharedResourceId of sharedResourceIds) {
            if (sharedResourceId in sharedNotesCountByResourceId) {
                sharedNotesCountByResourceId[sharedResourceId] += 1
            }
        }
    }

    return {
        myNotesCount,
        sharedNotesCountByResourceId,
    }
}

function getSharedSourceParticipantName(params: {
    source: SharedNoteSourceListItem
    userId: string
    publicUserProfilesById: Record<string, PublicUserProfile>
}): string {
    const participant = params.source.participants.find(
        (sourceParticipant) => sourceParticipant.userId === params.userId,
    )
    const cachedProfile =
        params.publicUserProfilesById[params.userId] ?? participant?.profile

    return (
        cachedProfile?.name?.trim() ||
        participant?.name?.trim() ||
        'Shared user'
    )
}

function getLoadedVisibleNoteCount(notes: AnnotationEntity[]): number {
    return notes.filter((note) => {
        const localNote = note as AnnotationEntity & {
            unsaved?: boolean
            localSaveFailed?: boolean
        }

        return localNote.unsaved !== true || localNote.localSaveFailed === true
    }).length
}

function getSharedSourceAuthorUserIds(
    source: SharedNoteSourceListItem,
): Set<string> {
    return new Set([
        source.ownerUserId,
        ...source.participants
            .filter((participant) => participant.role !== 'viewer')
            .map((participant) => participant.userId),
    ])
}

function getSelectedSourceAuthorUserIds(params: {
    selectedSource: NotesSourceSelection
    selectedSharedSource?: SharedNoteSourceListItem
    sourceContext?: NotesListSourceContext
    currentUserId?: string
}): Set<string> | undefined {
    if (params.selectedSource.type === 'my') {
        if (params.sourceContext?.publicNoteId?.trim()) {
            return undefined
        }

        return params.currentUserId
            ? new Set([params.currentUserId])
            : undefined
    }

    if (params.selectedSharedSource) {
        return getSharedSourceAuthorUserIds(params.selectedSharedSource)
    }

    if (
        params.sourceContext?.sharedResourceId ===
            params.selectedSource.sharedResourceId &&
        params.sourceContext.authorUserIds != null
    ) {
        return new Set(params.sourceContext.authorUserIds)
    }

    return new Set()
}

function filterNotesByAuthor(params: {
    notes: AnnotationEntity[]
    authorUserIds?: Set<string>
}): AnnotationEntity[] {
    if (params.authorUserIds == null) {
        return params.notes
    }

    if (params.authorUserIds.size === 0) {
        return []
    }

    return params.notes.filter(
        (note) =>
            note.user_id != null && params.authorUserIds?.has(note.user_id),
    )
}

function filterNotesBySelectedSourceVisibility(params: {
    notes: AnnotationEntity[]
    selectedSource: NotesSourceSelection
    publicNoteId?: string
}): AnnotationEntity[] {
    const publicNoteId = params.publicNoteId?.trim()
    if (publicNoteId) {
        return params.notes.filter(
            (note) => note.id === publicNoteId && note.private !== true,
        )
    }

    if (params.selectedSource.type === 'my') {
        return params.notes
    }

    return params.notes.filter((note) => note.private !== true)
}

const NamedEntityAssociationsPanel = (props: {
    contentEntityId: string
    associations: NamedEntityAssociation[]
    loadState: TaskState
    loadError: string | null
    onSubmitFeedback?: NamedEntityFeedbackSubmitter
}) => {
    const context = useUIContext()
    const ownedLogicInputs5: NamedEntityAssociationsPanelLogicProps = {
        contentEntityId: props.contentEntityId,
        onSubmitFeedback: props.onSubmitFeedback,
        getErrorMessage,
        successMessage: NAMED_ENTITY_FEEDBACK_THANKS,
        browserWindow: typeof window === 'undefined' ? null : window,
    }
    const { logic, state } = useLogic({
        LogicClass: NamedEntityAssociationsPanelLogic,
        deps: {},
        inputs: ownedLogicInputs5,
    })
    const { feedbackDetailsTextAreaRef } = logic

    const dialogBinding0 = useOverlay({
        kind: 'dialog',
        isOpen: state.reportingAssociation != null,
        onClose: logic.closeReportDialog,
        documentSurface: context.shadowRoot != null ? 'injected' : 'owned',
        shouldClose: () => state.submitReportState !== 'running',
    })
    if (props.loadState === 'pristine' || props.loadState === 'running') {
        return <NotesListLoadingState />
    }
    if (props.loadState === 'error') {
        return (
            <Alert
                data-feature-part="NamedEntityLoadError"
                variant="error"
                className="m-2"
            >
                {props.loadError}
            </Alert>
        )
    }
    if (props.associations.length === 0) {
        return <MessagePanel size="compact" title="No named entities yet" />
    }

    const expandedAssociation =
        props.associations.find(
            (association) =>
                association.namedEntity.id === state.expandedNamedEntityId,
        ) ?? null

    return (
        <div
            data-feature-part="NamedEntityPanel"
            className="flex min-w-0 flex-col gap-3 p-2"
            data-testid="notes-named-entities-panel"
        >
            {state.successMessage != null && (
                <Alert
                    data-feature-part="NamedEntityReportSuccess"
                    role="status"
                >
                    {state.successMessage}
                </Alert>
            )}
            <div
                data-feature-part="NamedEntitySection"
                className="flex flex-col items-stretch gap-2 min-w-0"
            >
                <div
                    data-feature-part="NamedEntityPillCloud"
                    className="flex min-w-0 flex-wrap items-center gap-2"
                >
                    {props.associations.map((association) => {
                        const isExpanded =
                            state.expandedNamedEntityId ===
                            association.namedEntity.id
                        return (
                            <Group
                                data-feature-part="NamedEntityPill"
                                key={association.namedEntity.id}
                                aria-label={
                                    association.namedEntity.canonicalName
                                }
                                className="min-w-0 max-w-full"
                            >
                                <Button
                                    data-feature-part="NamedEntityPillMainButton"
                                    className="min-w-0 shrink"
                                    variant={
                                        isExpanded ? 'secondary' : 'outline'
                                    }
                                    size="sm"
                                    type="button"
                                    aria-expanded={isExpanded}
                                    aria-label={`Show ${association.namedEntity.canonicalName} details`}
                                    onClick={() =>
                                        logic.toggleExpandedAssociation(
                                            association,
                                        )
                                    }
                                >
                                    <span
                                        data-feature-part="NamedEntityPillText"
                                        className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"
                                    >
                                        {association.namedEntity.canonicalName}
                                    </span>
                                    <Badge
                                        data-feature-part="NamedEntityKindLabel"
                                        variant="secondary"
                                    >
                                        {association.namedEntity.kind}
                                    </Badge>
                                </Button>
                                {props.onSubmitFeedback != null && (
                                    <Fragment>
                                        <GroupSeparator />
                                        <Button
                                            data-feature-part="NamedEntityReportButton"
                                            variant="outline"
                                            size="icon-sm"
                                            type="button"
                                            aria-label={`Report ${association.namedEntity.canonicalName} association`}
                                            title="Report wrong association"
                                            onClick={(event) =>
                                                logic.openReportDialog(
                                                    association,
                                                    event,
                                                )
                                            }
                                        >
                                            <CircleAlertIcon className="shrink-0" />
                                        </Button>
                                    </Fragment>
                                )}
                            </Group>
                        )
                    })}
                </div>
                {expandedAssociation != null && (
                    <Card
                        data-feature-part="NamedEntityEvidencePanel"
                        className="min-w-0"
                        data-testid="named-entity-evidence-panel"
                    >
                        <CardPanel>
                            <div
                                data-feature-part="NamedEntityEvidenceHeader"
                                className="flex items-center gap-2 min-w-0"
                            >
                                <div
                                    data-feature-part="NamedEntityEvidenceTitle"
                                    className="min-w-0 overflow-hidden text-ellipsis"
                                >
                                    {
                                        expandedAssociation.namedEntity
                                            .canonicalName
                                    }
                                </div>
                                <span data-feature-part="NamedEntityEvidenceMeta">
                                    {getNamedEntityCertaintyLabel(
                                        expandedAssociation.extractionCertainty,
                                    )}
                                </span>
                                <span data-feature-part="NamedEntityEvidenceMeta">
                                    {getNamedEntityMentionCountLabel(
                                        expandedAssociation.evidenceCount,
                                    )}
                                </span>
                            </div>
                        </CardPanel>
                    </Card>
                )}
            </div>
            {state.reportingAssociation != null && (
                <Dialog
                    {...dialogBinding0.rootProps}
                    {...dialogBinding0.modalProps}
                >
                    <DialogPopup
                        portalProps={dialogBinding0.portalProps}
                        {...dialogBinding0.popupProps}
                        {...dialogBinding0.focusProps}
                        data-feature-part="NamedEntityReportDialog"
                        data-testid="named-entity-report-dialog"
                        showCloseButton={false}
                    >
                        <DialogHeader data-feature-part="NamedEntityReportHeader">
                            <div className="flex items-center justify-between gap-2">
                                <DialogTitle data-feature-part="NamedEntityReportTitle">
                                    Report association
                                </DialogTitle>
                                <Button
                                    data-feature-part="NamedEntityReportCloseButton"
                                    type="button"
                                    aria-label="Close report dialog"
                                    onClick={logic.closeReportDialog}
                                    variant="ghost"
                                    size="icon-sm"
                                >
                                    <XIcon className="shrink-0" />
                                </Button>
                            </div>
                            <DialogDescription
                                data-feature-part="NamedEntityReportEntityName"
                                className="wrap-anywhere"
                            >
                                {
                                    state.reportingAssociation.namedEntity
                                        .canonicalName
                                }
                            </DialogDescription>
                        </DialogHeader>
                        <DialogPanel>
                            <div className="flex min-w-0 flex-col gap-4">
                                <div
                                    data-feature-part="NamedEntityReportOptions"
                                    className="flex flex-col gap-2"
                                >
                                    {NAMED_ENTITY_FEEDBACK_OPTIONS.map(
                                        (option) => (
                                            <Button
                                                data-feature-part="NamedEntityReportOption"
                                                variant={
                                                    state.feedbackType ===
                                                    option.type
                                                        ? 'secondary'
                                                        : 'outline'
                                                }
                                                aria-pressed={
                                                    state.feedbackType ===
                                                    option.type
                                                }
                                                key={option.type}
                                                type="button"
                                                onClick={() =>
                                                    logic.setFeedbackType(
                                                        option.type,
                                                    )
                                                }
                                            >
                                                {option.label}
                                            </Button>
                                        ),
                                    )}
                                </div>
                                <Field
                                    data-feature-part="NamedEntityReportDetailsField"
                                    name="details"
                                    invalid={
                                        state.submitReportError != null &&
                                        state.feedbackType === 'other' &&
                                        state.feedbackDetails.trim().length ===
                                            0
                                    }
                                >
                                    <FieldLabel data-feature-part="NamedEntityReportDetailsLabel">
                                        Details
                                        {state.feedbackType === 'other'
                                            ? ' required'
                                            : ''}
                                    </FieldLabel>
                                    <Textarea
                                        onKeyDown={(event) =>
                                            event.stopPropagation()
                                        }
                                        value={state.feedbackDetails}
                                        placeholder="Add context"
                                        size="sm"
                                        rows={3}
                                        onChange={(event) =>
                                            logic.setFeedbackDetails(
                                                event.target.value,
                                            )
                                        }
                                        ref={feedbackDetailsTextAreaRef}
                                        disabled={
                                            state.submitReportState ===
                                            'running'
                                        }
                                        required={
                                            state.feedbackType === 'other'
                                        }
                                    />
                                </Field>
                                {state.submitReportError != null && (
                                    <Alert
                                        data-feature-part="NamedEntityReportError"
                                        variant="error"
                                    >
                                        {state.submitReportError}
                                    </Alert>
                                )}
                            </div>
                        </DialogPanel>
                        <DialogFooter data-feature-part="NamedEntityReportFooter">
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={logic.closeReportDialog}
                                disabled={state.submitReportState === 'running'}
                            >
                                Cancel
                            </Button>
                            <Button
                                variant="default"
                                size="sm"
                                aria-label="Report association"
                                loading={state.submitReportState === 'running'}
                                onClick={() => void logic.submitReport()}
                            >
                                Report
                            </Button>
                        </DialogFooter>
                    </DialogPopup>
                </Dialog>
            )}
        </div>
    )
}

function resolveAnnotationSourceTitle(params: {
    annotationId: string
    contentEntities: Record<string, ContentEntity>
    referencesByContentEntityId: Record<
        string,
        { contentEntityIds: ContentEntityReference[]; tagIds: string[] }
    >
}): string | null {
    return getContentEntityDisplayTitle(
        resolveAnnotationSourceEntity(params) ?? undefined,
        {
            allowIdFallback: false,
        },
    )
}

export const NotesList = (props: Props) => {
    const context = useUIContext()
    const { SearchComponent, ReferenceSearchOverlaySurface, ResultCardFrame } =
        context.uiCapabilities.search
    const canUseNamedEntityIndexing = useFeatureFlag(
        NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
    )

    const globalState = useLogicState(context.globalLogic)
    const referencesByContentEntityId = globalState.referencesByContentEntityId
    const notesLoadStateByContentEntityId =
        globalState.notesLoadStateByContentEntityId
    // Only the cache entries the list reads, not the whole cache.
    const { state: notesCacheState } = useLogic({
        LogicClass: NotesContentEntitiesLogic,
        deps: { globalLogic: context.globalLogic },
        inputs: { contentEntityId: props.contentEntityId },
    })
    const contentEntities = notesCacheState.contentEntities
    const currentUserId = globalState.user?.id
    const currentUserName = globalState.user?.name
    const hasAuthSession = globalState.hasAuthSession
    const currentUserPublicProfileLoadState =
        globalState.currentUserPublicProfileLoadState
    const publicUserProfilesById = globalState.publicUserProfilesById
    const resolvedContentEntityByAnyId = resolveContentEntityByAnyId(
        { contentEntities },
        props.contentEntityId,
    )
    const resolvedContentEntityId =
        resolvedContentEntityByAnyId?.id ?? props.contentEntityId
    const resolvedContentEntity =
        resolvedContentEntityByAnyId ?? contentEntities[resolvedContentEntityId]
    const anonymousUserProfile =
        currentUserId != null
            ? publicUserProfilesById[currentUserId]
            : undefined
    const ownedLogicInputs6: NotesListViewLogicProps = {
        initialNewNoteContentPresent: props.initialNewNoteContent != null,
        initialSidebarSection: props.initialSidebarSection,
        dashboardViewType: props.dashboardViewType,
        browserWindow: typeof window === 'undefined' ? null : window,
        contentEntityId: props.contentEntityId,
        initialNewNoteContent: props.initialNewNoteContent,
        initialNewNoteContentRequestKey: props.initialNewNoteContentRequestKey,
        resolvedContentEntityId,
        resolvedContentEntity,
        canUseNamedEntityIndexing,
        providedNamedEntityAssociations: props.namedEntityAssociations,
        namedEntityAssociationsSearch: context.bgModules.search,
        hasAuthSession,
        currentUserId,
        currentUserName,
        currentUserPublicProfileLoadState,
        currentUserPublicProfileName: anonymousUserProfile?.name,
        onReferenceSearchStateChange: props.onReferenceSearchStateChange,
    }
    const { logic: viewLogic, state: viewState } = useLogic({
        LogicClass: NotesListViewLogic,
        deps: {
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
        },
        inputs: ownedLogicInputs6,
    })
    const {
        shareState,
        shareError,
        isShareDropdownOpen,
        shareLink,
        shareGrants,
        isShareInviteCopied,
        isShareInviteRoleMenuOpen,
        isSharePermissionSaving,
        isShareDisplayNameGateOpen,
        sharePermission,
        shareTitleInput,
        isShareTitleSaving,
        removingGrantUserId,
        isAnonymousDisplayNameGateOpen,
        hasNewNoteComposerActivated,
        isNewNoteEditorInitialDisplayReady,
        expandedNewlySavedNoteIds,
        referenceSearchRequest,
        selectedSidebarSection,
        loadedNamedEntityAssociationsByContentId,
        notesRenderModelReadyKey,
        useCompactHeaderActions,
    } = viewState
    const setIsShareDropdownOpen = viewLogic.setShareDropdownOpen
    const setShareLink = viewLogic.setShareLink
    const setIsShareInviteRoleMenuOpen = viewLogic.setShareInviteRoleMenuOpen
    const setIsSharePermissionSaving = viewLogic.setSharePermissionSaving
    const setIsShareDisplayNameGateOpen = viewLogic.setShareDisplayNameGateOpen
    const setSharePermission = viewLogic.setSharePermission
    const setShareTitleInput = viewLogic.setShareTitleInput
    const setIsShareTitleSaving = viewLogic.setShareTitleSaving
    const setRemovingGrantUserId = viewLogic.setRemovingGrantUserId
    const setIsAnonymousDisplayNameGateOpen =
        viewLogic.setAnonymousDisplayNameGateOpen
    const setHasNewNoteComposerActivated = viewLogic.setNewNoteComposerActivated
    const setNewNoteEditorInitialDisplayReady =
        viewLogic.setNewNoteEditorInitialDisplayReady
    const setReferenceSearchRequest = viewLogic.setReferenceSearchRequest
    const setSelectedSidebarSection = viewLogic.setSelectedSidebarSection
    const sourceDropdownButtonElement = viewState.sourceDropdownButtonElement
    const exportButtonElement = viewState.exportButtonElement
    const shareButtonElement = viewState.shareButtonElement
    const shareInviteRoleButtonElement = viewState.shareInviteRoleButtonElement
    const {
        setSourceDropdownButtonElement,
        setExportButtonElement,
        setShareButtonElement,
        setShareInviteRoleButtonElement,
        newNoteEditorRef,
        setHeaderRowRef,
    } = viewLogic

    const ownedLogicInputs7: NotesListProps = {
        events: context.events,
        uiCapabilities: context.uiCapabilities,
        shadowRoot: context.shadowRoot,
        contentEntityId: props.contentEntityId,
        sourceContext: props.sourceContext,
        forceLoadRequestKey: props.forceLoadRequestKey,
    }
    const { logic, state } = useLogic({
        LogicClass: NotesListLogic,
        deps: {
            services: context.services,
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
            storage: context.storage,
        },
        inputs: ownedLogicInputs7,
    })
    const dashboardCardViewType =
        props.displayContext === 'dashboard' &&
        props.dashboardViewType != null &&
        props.dashboardViewType !== 'desktop'
            ? props.dashboardViewType
            : undefined
    const usesSidebarHeader = props.headerVariant === 'sidebar'
    const isNotesTitleHidden = hidesNotesTitle({
        usesSidebarHeader,
        canNavigateBack: props.canNavigateBack,
        dashboardViewType: props.dashboardViewType,
    })
    const isAnnotationRepliesMode = resolvedContentEntity?.type === 'annotation'
    const isPublicTokenSharedReader = !!props.sourceContext?.publicToken?.trim()
    const isPublicNoteReader = !!props.sourceContext?.publicNoteId?.trim()
    const selectedSource = state.selectedSource
    const annotationRelatedAnnotationsFilter =
        state.annotationRelatedAnnotationsFilter
    const selectedSharedResourceId =
        selectedSource.type === 'sharedResource'
            ? selectedSource.sharedResourceId
            : undefined
    const selectedSharedSource = selectedSharedResourceId
        ? state.sharedNoteSources.find(
              (source) => source.sharedResourceId === selectedSharedResourceId,
          )
        : undefined
    const selectedNotesSourceKey =
        selectedSource.type === 'sharedResource'
            ? `shared-source:${selectedSource.sharedResourceId}`
            : 'my'
    const selectedNotesRenderKey = isAnnotationRepliesMode
        ? resolvedContentEntityId
        : `${resolvedContentEntityId}:${selectedNotesSourceKey}`
    const selectedNotesLoadStateKey =
        selectedSharedResourceId != null && !isAnnotationRepliesMode
            ? buildSharedNotesReferenceKey({
                  sharedResourceId: selectedSharedResourceId,
                  contentId: resolvedContentEntityId,
              })
            : resolvedContentEntityId
    const selectedContentReferences = getReferencesForCachedContentEntity({
        id: resolvedContentEntityId,
        contentEntities,
        referencesByContentEntityId,
    })
    const selectedSourceReferences = getReferencesForSelectedNotesSource({
        rootReferences: selectedContentReferences?.contentEntityIds,
        selectedSharedResourceId: isAnnotationRepliesMode
            ? undefined
            : selectedSharedResourceId,
        selectedSharedSource,
        isAnnotationRepliesMode,
        contentEntities,
    })
    const hasSelectedNotesReferenceCache =
        (referencesByContentEntityId[selectedNotesLoadStateKey]
            ?.contentEntityIds.length ?? 0) > 0
    const pageNotesLoadState =
        notesLoadStateByContentEntityId[resolvedContentEntityId]
    const hasPageNotesReferenceCache =
        selectedContentReferences != null &&
        selectedContentReferences.contentEntityIds.length > 0
    const displayedNoteReferences = getDisplayedNoteReferences({
        references: selectedContentReferences?.contentEntityIds,
        isAnnotationRepliesMode,
        annotationRelatedAnnotationsFilter,
    })
    const selectedDisplayedNoteReferences = getDisplayedNoteReferences({
        references: selectedSourceReferences,
        isAnnotationRepliesMode,
        annotationRelatedAnnotationsFilter,
    })
    const sourceCounts = getNotesSourceCountsFromReferences({
        references: displayedNoteReferences,
        sharedSources: state.sharedNoteSources,
        contentEntities,
        currentUserId,
    })
    const notesLoadState =
        notesLoadStateByContentEntityId[selectedNotesLoadStateKey] ||
        (hasSelectedNotesReferenceCache ? 'success' : undefined) ||
        pageNotesLoadState ||
        (hasPageNotesReferenceCache ? 'success' : undefined) ||
        (selectedSharedResourceId != null
            ? state.selectedSharedSourceNotesLoadState
            : 'pristine')
    const notesRenderModelKey = `${selectedNotesRenderKey}:${notesLoadState}`
    const isNotesRenderModelReady =
        notesRenderModelReadyKey === notesRenderModelKey
    const shouldResolveNoteEntities =
        isNotesRenderModelReady &&
        (notesLoadState === 'success' ||
            notesLoadState === 'error' ||
            displayedNoteReferences.length > 0)
    const noteReferencesForDisplay =
        notesLoadState === 'success' || notesLoadState === 'error'
            ? selectedDisplayedNoteReferences
            : displayedNoteReferences
    const displayedNoteEntities = shouldResolveNoteEntities
        ? (getContentEntityReferenceIds(noteReferencesForDisplay)
              .map((id) => resolveContentEntityByAnyId({ contentEntities }, id))
              .filter(
                  (entity): entity is AnnotationEntity =>
                      entity?.type === 'annotation',
              ) ?? [])
        : []
    const sourceAuthorUserIds = getSelectedSourceAuthorUserIds({
        selectedSource,
        selectedSharedSource,
        sourceContext: props.sourceContext,
        currentUserId,
    })
    const noteEntities = isAnnotationRepliesMode
        ? displayedNoteEntities
        : filterNotesBySelectedSourceVisibility({
              notes: filterNotesByAuthor({
                  notes: displayedNoteEntities,
                  authorUserIds: sourceAuthorUserIds,
              }),
              selectedSource,
              publicNoteId: props.sourceContext?.publicNoteId,
          })
    const noteIds = noteEntities.map((note) => note.id)
    const loadedVisibleNoteCount = getLoadedVisibleNoteCount(noteEntities)
    const notesContentEntitySetLoadState =
        noteIds.length > 0
            ? 'success'
            : !isNotesRenderModelReady ||
                notesLoadState === 'running' ||
                notesLoadState === 'pristine'
              ? 'running'
              : notesLoadState === 'error'
                ? 'error'
                : 'success'
    const parentAnnotationContentEntitySetLoadState =
        resolvedContentEntity?.type === 'annotation' ? 'success' : 'running'
    const notes = noteEntities
    const selectedNotesSourceLoadIntentKey = `${selectedNotesRenderKey}:${
        props.forceLoadRequestKey ?? 'default'
    }`
    const notesContentEntitySetUpdateMode =
        viewLogic.getNotesContentEntitySetUpdateMode({
            noteCount: noteIds.length,
            selectedNotesSourceLoadIntentKey,
            lastRevealedNotesSourceLoadIntentKey:
                viewState.lastRevealedNotesSourceLoadIntentKey,
        })
    const selectedSourceButtonTitle =
        selectedSharedSource != null
            ? getSharedSourceTitle(selectedSharedSource)
            : selectedSharedResourceId != null
              ? 'Shared notes'
              : MY_NOTES_LABEL
    const selectedSourceButtonLabel =
        selectedSharedSource != null ? (
            <span
                data-feature-part="SelectedSourceButtonLabel"
                className="inline-flex items-center gap-1 min-w-0 max-w-45"
            >
                <span
                    data-feature-part="SelectedSourceButtonTitle"
                    className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"
                >
                    {selectedSourceButtonTitle}
                </span>
                <SourceParticipantAvatars
                    source={selectedSharedSource}
                    publicUserProfilesById={publicUserProfilesById}
                    requestProfile={
                        context.globalLogic.loadPublicUserProfileById
                    }
                />
            </span>
        ) : (
            selectedSourceButtonTitle
        )
    const selectedSourceButtonIcon =
        selectedSidebarSection === 'namedEntities' ||
        selectedSharedSource == null
            ? 'arrowDown'
            : undefined

    const noteAuthorUserIds = [
        ...new Set(
            notes
                .map((note) => note.user_id)
                .filter((userId): userId is string => {
                    return typeof userId === 'string' && userId.length > 0
                }),
        ),
    ]
    const shouldShowNoteAuthors =
        noteAuthorUserIds.length > 1 ||
        (noteAuthorUserIds.length === 1 &&
            noteAuthorUserIds[0] !== currentUserId)
    const noteAuthorHydrationKey = notes
        .map((note) => `${note.id}:${note.user_id ?? ''}`)
        .join('|')
    const shouldShowEmptyNotesPlaceholder =
        notesLoadState === 'success' &&
        isNotesRenderModelReady &&
        noteIds.length === 0 &&
        !isAnnotationRepliesMode
    const shouldRenderNotesSearchList =
        !shouldShowEmptyNotesPlaceholder &&
        (noteIds.length > 0 ||
            notesContentEntitySetLoadState === 'running' ||
            notesContentEntitySetLoadState === 'error')
    const handleOpenNestedNotes = (contentEntityId: string) =>
        logic.openNestedNotes(contentEntityId, props.onOpenNestedNotes)
    const handleNewNoteConfirm = (options?: EditorConfirmEditOptions) => {
        void logic.saveNote({
            saveAsPrivate: options?.saveAsPrivate,
            onNewNoteId: (noteId) => {
                viewLogic.addExpandedNewlySavedNote(noteId)
            },
        })
    }
    const globalContentEntityId = getCanonicalContentEntityId(
        resolvedContentEntity,
    )
    const shareContentType = isPersistedContentEntityType(
        resolvedContentEntity?.type,
    )
        ? resolvedContentEntity.type
        : undefined
    const namedEntityAssociations =
        props.namedEntityAssociations ??
        loadedNamedEntityAssociationsByContentId[resolvedContentEntityId] ??
        []
    const submitNamedEntityFeedback = props.onSubmitNamedEntityFeedback
        ? props.onSubmitNamedEntityFeedback
        : context.bgModules.search.submitNamedEntityFeedback
    const shouldShowNamedEntitiesOption =
        canUseNamedEntityIndexing &&
        (!usesSidebarHeader || !props.canNavigateBack) &&
        hasAuthSession === true &&
        !isAnnotationRepliesMode
    const isNamedEntitiesSection =
        shouldShowNamedEntitiesOption &&
        selectedSidebarSection === 'namedEntities'
    const canEditPublicTokenSharedReader =
        !isPublicTokenSharedReader ||
        (currentUserId != null &&
            selectedSharedSource?.currentUserRole === 'writer')
    const canEditSelectedSource =
        !isNamedEntitiesSection &&
        !isPublicNoteReader &&
        canEditPublicTokenSharedReader &&
        (selectedSharedSource == null ||
            selectedSharedSource.currentUserRole === 'writer')
    const focusNewNoteEditorIfNeeded = (editor: MemexEditorRef | null) =>
        viewLogic.focusNewNoteEditorIfNeeded(editor, {
            canEditSelectedSource,
            autoFocusKey: selectedNotesRenderKey,
        })
    const canShareCurrentContentEntity =
        !isNamedEntitiesSection &&
        (!usesSidebarHeader || !props.canNavigateBack) &&
        props.displayContext === 'sidebar' &&
        !isAnnotationRepliesMode &&
        hasAuthSession === true &&
        shareContentType != null &&
        globalContentEntityId != null
    const shouldShowSourceDropdown =
        !isNamedEntitiesSection &&
        (!usesSidebarHeader || !props.canNavigateBack) &&
        hasAuthSession === true &&
        !isAnnotationRepliesMode
    const canExportNotes =
        !isNamedEntitiesSection &&
        notesLoadState === 'success' &&
        notes.length > 0
    const shouldShowExportButton = !isNamedEntitiesSection && notes.length > 0
    useLogic({
        LogicClass: NotesListSyncLogic,
        deps: { viewLogic, notesLogic: logic },
        inputs: {
            isAnnotationRepliesMode,
            onSourceContextChange: props.onSourceContextChange,
            selectedSharedResourceId,
            selectedSharedSource,
            notesRenderModelKey,
            notesRenderKey: selectedNotesRenderKey,
            isNotesRenderModelReady,
            notesLoadState,
            selectedNotesSourceLoadIntentKey,
            selectedSidebarSection,
            shouldShowNamedEntitiesOption,
            notes,
            noteAuthorHydrationKey,
        },
    })
    const currentUserDisplayName =
        currentUserName?.trim() || anonymousUserProfile?.name?.trim()
    const hasResolvedCurrentUserDisplayNameState =
        currentUserPublicProfileLoadState === 'success'
    const shouldShowAnonymousUserHeader =
        usesSidebarHeader &&
        props.displayContext === 'sidebar' &&
        hasAuthSession === true &&
        currentUserId != null &&
        hasResolvedCurrentUserDisplayNameState &&
        !currentUserDisplayName
    const annotationSourceEntity = isAnnotationRepliesMode
        ? notesCacheState.annotationSourceEntity
        : null
    const displayTitle = isAnnotationRepliesMode
        ? (getContentEntityDisplayTitle(annotationSourceEntity ?? undefined, {
              allowIdFallback: false,
          }) ?? props.title)
        : props.title
    const sidebarHeaderTitle =
        displayTitle ??
        getContentEntityDisplayTitle(resolvedContentEntity) ??
        'Notes'
    const annotationReferenceSuppressionEntities = isAnnotationRepliesMode
        ? [resolvedContentEntity, annotationSourceEntity]
        : [resolvedContentEntity]
    const annotationReferenceSuppressionEntityIds =
        annotationReferenceSuppressionEntities.flatMap((entity) =>
            getEquivalentContentEntityIds(entity),
        )
    const annotationReferenceSuppressionContentEntityId =
        annotationReferenceSuppressionEntityIds[0]
    const suppressedAnnotationReferenceEntityIds =
        annotationReferenceSuppressionEntityIds.filter(
            (id, index, ids): id is string =>
                typeof id === 'string' &&
                id.trim().length > 0 &&
                ids.indexOf(id) === index,
        )
    const renderSourceDropdownAvatar = (
        userId: string,
        fallbackName: string,
        testId: string,
    ) => (
        <CachedUserProfileAvatar
            userId={userId}
            cache={publicUserProfilesById}
            fallbackName={fallbackName}
            requestProfile={context.globalLogic.loadPublicUserProfileById}
            title={fallbackName}
            testId={testId}
            avatarFallbackTestId={`${testId}-fallback`}
        />
    )
    const renderSharedSourceDropdownAvatar = (
        source: SharedNoteSourceListItem,
        userId: string,
    ) =>
        renderSourceDropdownAvatar(
            userId,
            getSharedSourceParticipantName({
                source,
                userId,
                publicUserProfilesById: publicUserProfilesById,
            }),
            `notes-source-shared-avatar-${source.sharedResourceId}-${userId}`,
        )
    const exportDropdownItems = [
        {
            id: 'notes-export-markdown',
            label: 'Markdown',
            action: () => {
                logic.setExportDropdownOpen(false)
                void logic.exportVisibleNotes('markdown', notes)
            },
            testId: 'notes-export-markdown',
        },
        {
            id: 'notes-export-html',
            label: 'HTML',
            action: () => {
                logic.setExportDropdownOpen(false)
                void logic.exportVisibleNotes('html', notes)
            },
            testId: 'notes-export-html',
        },
        {
            id: 'notes-export-rich-text',
            label: 'Rich Text',
            action: () => {
                logic.setExportDropdownOpen(false)
                void logic.exportVisibleNotes('rich-text', notes)
            },
            testId: 'notes-export-rich-text',
        },
    ]
    const handleNewNoteEditorRef = (ref: MemexEditorRef | null) => {
        viewLogic.setNewNoteEditor(ref)
        context.globalLogic.registerEditor(DEFAULT_NOTES_EDITOR_ID, ref)
        focusNewNoteEditorIfNeeded(ref)
    }
    const activateNewNoteComposer = () => {
        setHasNewNoteComposerActivated(true)
        context.globalLogic.setActiveEditorId(DEFAULT_NOTES_EDITOR_ID)
    }
    const cancelNewNoteEdit = () => {
        logic.cancelNoteEdit()
        setHasNewNoteComposerActivated(false)
    }
    // Effect: focus of the new note editor once per notes source when it can be edited.
    useEffect(() => {
        viewLogic.focusNewNoteEditorIfNeeded(newNoteEditorRef.current, {
            canEditSelectedSource,
            autoFocusKey: selectedNotesRenderKey,
        })
    }, [
        viewLogic,
        newNoteEditorRef,
        canEditSelectedSource,
        selectedNotesRenderKey,
    ])
    const handleReferenceSearchStateChange =
        viewLogic.handleReferenceSearchStateChange
    const closeReferenceSearch = () => {
        referenceSearchRequest?.onClose()
        setReferenceSearchRequest(null)
    }
    const openNewNoteReferenceSearch = viewLogic.openNewNoteReferenceSearch
    const addYoutubeTimestampToNewNote = () => {
        context.events.emitDetached({
            type: 'youtubeTimestampReferenceRequested',
            routing: 'new-note',
        })
    }
    const addSocialVideoTimestampToNewNote = () => {
        context.events.emitDetached({
            type: 'videoTimestampReferenceRequested',
            routing: 'new-note',
        })
    }
    const isYoutubeContentEntity =
        resolvedContentEntity?.type === 'youtube' ||
        resolvedContentEntity?.type === 'youtubeShorts'
    const isSocialVideoContentEntity =
        isSocialPostContentType(resolvedContentEntity?.type) ||
        (resolvedContentEntity?.type === 'web' &&
            (isXUrl(resolvedContentEntity.url) ||
                getSocialVideoPostTypeForUrl(resolvedContentEntity.url) !=
                    null))
    const { logic: shareLogic } = useLogic({
        LogicClass: NotesShareLogic,
        deps: {
            viewLogic,
            notesLogic: logic,
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
            services: context.services,
        },
        inputs: {
            canShareCurrentContentEntity,
            globalContentEntityId,
            resolvedContentEntity,
        },
    })

    const shouldShowShareMyNotesSourceAction =
        canShareCurrentContentEntity && state.sharedNoteSources.length === 0
    const sourceDropdownItems: ListMenuItem[] = [
        {
            id: 'my-notes',
            label: MY_NOTES_LABEL,
            endAdornment: (
                <Badge
                    data-feature-part="SourceCountPill"
                    aria-label={`${sourceCounts.myNotesCount} my notes`}
                    className="inline-flex items-center justify-center pointer-events-none"
                >
                    {sourceCounts.myNotesCount}
                </Badge>
            ),
            selected:
                selectedSidebarSection === 'notes' &&
                state.selectedSource.type === 'my',
            role: 'menuitem',
            onClick: () => {
                setSelectedSidebarSection('notes')
                logic.setSourceDropdownOpen(false)
                void logic.selectMyNotes()
            },
            testId: 'notes-source-my-notes',
        },
        ...(shouldShowShareMyNotesSourceAction
            ? [
                  {
                      id: 'share-my-notes',
                      label: 'Share my Notes',
                      icon: Share2Icon,
                      role: 'menuitem' as const,
                      onClick: () => {
                          logic.setSourceDropdownOpen(false)
                          shareLogic.openShareDropdown()
                      },
                      testId: 'notes-source-share-my-notes',
                  },
              ]
            : []),
        ...state.sharedNoteSources.map((source) => ({
            id: source.sharedResourceId,
            label:
                source.resourceType === 'view'
                    ? `${getSharedSourceTitle(source)} ${formatSharedSourceCurrentUserRole(
                          source,
                          currentUserId,
                      )}`
                    : `Shared notes ${formatSharedSourceCurrentUserRole(
                          source,
                          currentUserId,
                      )}`,
            content: (
                <span
                    data-feature-part="SourceDropdownOption"
                    className="flex flex-col min-w-0"
                >
                    <span
                        data-feature-part="SourceDropdownOptionTitle"
                        className="min-w-0 overflow-hidden text-ellipsis"
                    >
                        {getSharedSourceOptionTitle(source)}
                    </span>
                </span>
            ),
            endAdornment: (
                <>
                    <span
                        data-feature-part="SharedSourceAccessAvatars"
                        className="inline-flex min-w-0"
                    >
                        <AccessAvatarGroups
                            access={getSharedSourceAccess(source)}
                            renderAvatar={(userId) =>
                                renderSharedSourceDropdownAvatar(source, userId)
                            }
                            maxVisibleAvatars={3}
                            writeTooltip="Contributors"
                            readTooltip="Viewers"
                        />
                    </span>
                    <Badge
                        data-feature-part="SourceCountPill"
                        aria-label={`${
                            sourceCounts.sharedNotesCountByResourceId[
                                source.sharedResourceId
                            ] ?? 0
                        } shared notes`}
                        className="inline-flex items-center justify-center pointer-events-none"
                    >
                        {sourceCounts.sharedNotesCountByResourceId[
                            source.sharedResourceId
                        ] ?? 0}
                    </Badge>
                </>
            ),
            multiline: true,
            selected:
                selectedSidebarSection === 'notes' &&
                state.selectedSource.type === 'sharedResource' &&
                state.selectedSource.sharedResourceId ===
                    source.sharedResourceId,
            role: 'menuitem' as const,
            density: 'roomy' as const,
            onClick: () => {
                setSelectedSidebarSection('notes')
                logic.setSourceDropdownOpen(false)
                void logic.selectSharedNoteSource(source.sharedResourceId)
            },
            testId: `notes-source-shared-${source.sharedResourceId}`,
        })),
    ]
    const exportMenuOverlay = useResponsiveOverlay({
        kind: 'menu',
        isOpen: state.isExportDropdownOpen && canExportNotes,
        targetRef: exportButtonElement,
        onClose: () => logic.setExportDropdownOpen(false),
        placement: 'bottom-end',
        portalContainer: context.shadowRoot ?? undefined,
    })
    const renderExportControl = (isIconOnly: boolean) => (
        <>
            <LazyTooltip
                render={
                    <span>
                        <Button
                            variant="outline"
                            size="sm"
                            aria-label={
                                state.isExportCopied ? 'Copied' : 'Export'
                            }
                            ref={setExportButtonElement}
                            disabled={!canExportNotes}
                            onClick={() =>
                                logic.setExportDropdownOpen(
                                    !state.isExportDropdownOpen,
                                )
                            }
                        >
                            {state.isExportCopied ? (
                                <CheckIcon size="16px" className="shrink-0" />
                            ) : (
                                <DownloadIcon
                                    size="16px"
                                    className="shrink-0"
                                />
                            )}
                            {isIconOnly
                                ? undefined
                                : state.isExportCopied
                                  ? 'Copied'
                                  : 'Export'}
                        </Button>
                    </span>
                }
                side="top"
                align="center"
                sideOffset={4}
                content={'Export notes'}
            />
            {state.isExportDropdownOpen && canExportNotes ? (
                <Menu {...exportMenuOverlay.rootProps} modal={false}>
                    <MenuPopup
                        anchor={exportButtonElement}
                        aria-label="Export notes"
                        {...exportMenuOverlay.positionProps}
                        portalProps={exportMenuOverlay.portalProps}
                        {...exportMenuOverlay.popupProps}
                        {...exportMenuOverlay.focusProps}
                        {...exportMenuOverlay.menuPopupProps}
                        data-feature-part="ExportDropdown"
                        className="w-max"
                    >
                        {exportDropdownItems.map((item, index) => (
                            <MenuItem
                                key={index}
                                data-testid={item.testId}
                                closeOnClick={false}
                                onClick={() => {
                                    logic.setExportDropdownOpen(false)
                                    item.action()
                                }}
                            >
                                {item.label}
                            </MenuItem>
                        ))}
                    </MenuPopup>
                </Menu>
            ) : null}
        </>
    )
    const popoverBinding2 = useOverlay({
        kind: 'popover',
        isOpen: state.isSourceDropdownOpen,
        targetRef: sourceDropdownButtonElement,
        onClose: () => logic.setSourceDropdownOpen(false),
        placement: 'bottom-start',
        portalContainer: context.shadowRoot ?? undefined,
    })
    const popoverBinding3 = useOverlay({
        kind: 'popover',
        isOpen: state.isSourceDropdownOpen,
        targetRef: sourceDropdownButtonElement,
        onClose: () => logic.setSourceDropdownOpen(false),
        placement: 'bottom-start',
        portalContainer: context.shadowRoot ?? undefined,
    })
    const popoverBinding4 = useOverlay({
        kind: 'popover',
        targetRef: shareButtonElement,
        placement: 'bottom-end',
        onClose: shareLogic.closeShareDropdown,
        portalContainer: context.shadowRoot ?? undefined,
        isOpen:
            isShareDropdownOpen &&
            canShareCurrentContentEntity &&
            (!!displayTitle ||
                canShareCurrentContentEntity ||
                props.canNavigateBack ||
                shouldShowSourceDropdown ||
                shouldShowExportButton) &&
            !usesSidebarHeader,
    })
    const popoverBinding1 = useOverlay({
        kind: 'popover',
        targetRef: shareButtonElement,
        placement: 'bottom-end',
        onClose: shareLogic.closeShareDropdown,
        portalContainer: context.shadowRoot ?? undefined,
        isOpen: isShareDropdownOpen,
    })
    const shareControl = (
        <>
            <LazyTooltip
                render={
                    <Button
                        variant="outline"
                        size="sm"
                        aria-label="Share"
                        ref={setShareButtonElement}
                        onClick={shareLogic.openShareDropdown}
                    >
                        <Share2Icon size="16px" className="shrink-0" />
                        {useCompactHeaderActions ? undefined : 'Share'}
                    </Button>
                }
                side="top"
                align="center"
                sideOffset={4}
                content={'Share notes'}
            />
            {isShareDropdownOpen ? (
                <Popover {...popoverBinding1.rootProps} modal={false}>
                    <PopoverPopup
                        anchor={shareButtonElement}
                        {...popoverBinding1.positionProps}
                        portalProps={popoverBinding1.portalProps}
                        {...popoverBinding1.popupProps}
                        {...popoverBinding1.focusProps}
                        className="w-80 overflow-hidden"
                    >
                        <ShareDropdownOverlayContent
                            shareState={shareState}
                            shareLink={shareLink}
                            shareError={shareError}
                            sharePermission={sharePermission}
                            shareTitleInput={shareTitleInput}
                            shareGrants={shareGrants}
                            isShareInviteCopied={isShareInviteCopied}
                            isShareInviteRoleMenuOpen={
                                isShareInviteRoleMenuOpen
                            }
                            isSharePermissionSaving={isSharePermissionSaving}
                            isShareTitleSaving={isShareTitleSaving}
                            removingGrantUserId={removingGrantUserId}
                            shareInviteRoleButtonElement={
                                shareInviteRoleButtonElement
                            }
                            setShareInviteRoleButtonElement={
                                setShareInviteRoleButtonElement
                            }
                            portalContainer={context.shadowRoot ?? undefined}
                            setShareTitleInput={setShareTitleInput}
                            shareLogic={shareLogic}
                            setShareInviteRoleMenuOpen={
                                setIsShareInviteRoleMenuOpen
                            }
                        />
                    </PopoverPopup>
                </Popover>
            ) : null}
        </>
    )
    const segmentedOptions2: {
        value: AnnotationRelatedAnnotationsFilter
        ariaLabel: string
        label?: ReactNode
        icon?: IconSource
        tooltip?: ReactNode
    }[] = ANNOTATION_RELATED_ANNOTATION_FILTER_OPTIONS
    const notesComposer = canEditSelectedSource ? (
        <>
            {isAnnotationRepliesMode ? (
                <TooltipProvider>
                    <ToggleGroup
                        value={[annotationRelatedAnnotationsFilter]}
                        aria-label={'Filter related annotations'}
                        className={'self-stretch mt-2 mr-2 mb-0 ml-2'}
                        data-feature-part={'RelatedAnnotationsToggle'}
                        onValueChange={(values) =>
                            logic.applyAnnotationRelatedAnnotationsToggleValue(
                                values[0],
                            )
                        }
                    >
                        {' '}
                        {segmentedOptions2.map((option) => (
                            <LazyTooltip
                                key={option.value}
                                render={
                                    <ToggleGroupItem
                                        value={option.value}
                                        aria-label={option.ariaLabel}
                                        onMouseDown={(event) =>
                                            event.preventDefault()
                                        }
                                    />
                                }
                                disabled={!option.tooltip}
                                side="top"
                                align="center"
                                sideOffset={4}
                                content={option.tooltip}
                            >
                                {option.icon ? (
                                    <SourceIcon icon={option.icon} />
                                ) : null}
                                {option.label}
                            </LazyTooltip>
                        ))}
                    </ToggleGroup>
                </TooltipProvider>
            ) : null}
            <div
                data-feature-part="TopEditorContainer"
                className="flex flex-none min-w-0 w-full p-2"
            >
                <div
                    data-feature-part="AddNoteComposerCard"
                    data-testid="add-note-composer-card"
                    className="w-full min-w-0"
                    onPointerDownCapture={activateNewNoteComposer}
                    onKeyDownCapture={activateNewNoteComposer}
                >
                    <AnnotationEditor
                        key={`${DEFAULT_NOTES_EDITOR_ID}:${
                            props.initialNewNoteContentRequestKey ?? 0
                        }`}
                        editorId={DEFAULT_NOTES_EDITOR_ID}
                        ref={handleNewNoteEditorRef}
                        content={props.initialNewNoteContent}
                        onConfirm={handleNewNoteConfirm}
                        onCancel={cancelNewNoteEdit}
                        placeholder={
                            isAnnotationRepliesMode
                                ? 'Add a reply...'
                                : 'Add a note...'
                        }
                        currentContentEntityId={
                            annotationReferenceSuppressionContentEntityId
                        }
                        onInitialDisplayReady={() =>
                            setNewNoteEditorInitialDisplayReady(true)
                        }
                        composerFooter={
                            hasNewNoteComposerActivated ? (
                                <NoteEditorFooter
                                    logic={logic}
                                    editorRef={newNoteEditorRef}
                                    isTagPickerOpen={
                                        !!state.isTagPickerOpen['new']
                                    }
                                    onOpenReferenceSearch={
                                        openNewNoteReferenceSearch
                                    }
                                    onCancel={cancelNewNoteEdit}
                                    onAddYoutubeTimestamp={
                                        props.displayContext !== 'sidebar'
                                            ? undefined
                                            : isYoutubeContentEntity
                                              ? addYoutubeTimestampToNewNote
                                              : isSocialVideoContentEntity
                                                ? addSocialVideoTimestampToNewNote
                                                : undefined
                                    }
                                    onSave={handleNewNoteConfirm}
                                />
                            ) : null
                        }
                    />
                </div>
            </div>
        </>
    ) : null
    const getResultCardOverrides = (
        entity: SearchResultEntity,
    ): SearchResultCardOverrides | undefined => {
        if (entity.type !== 'annotation') {
            return undefined
        }

        const note = entity as AnnotationEntity
        const hasLocalSaveFailed =
            (note as AnnotationEntity & { localSaveFailed?: boolean })
                .localSaveFailed === true &&
            state.succeededUnsavedNoteRetryIds[note.id] !== true
        const canEditNote =
            canEditSelectedSource &&
            isAnnotationOwnedByCurrentUser(note, currentUserId)
        const noteAuthor =
            shouldShowNoteAuthors && note.user_id != null
                ? publicUserProfilesById[note.user_id]
                : undefined
        const noteAuthorName = noteAuthor?.name?.trim() || 'Anonymous User'
        const contentHeader =
            noteAuthor && note.user_id != null ? (
                <NoteAuthorCachedIdentity
                    userId={note.user_id}
                    cache={publicUserProfilesById}
                    fallbackName={noteAuthorName}
                    requestProfile={
                        context.globalLogic.loadPublicUserProfileById
                    }
                />
            ) : undefined
        const readerPath = buildSharedReadPath({
            contentId: note.id,
            inviteToken: props.sourceContext?.publicToken,
        })

        return {
            contentHeader,
            contentHeaderIncludesAnnotationAuthor: contentHeader != null,
            footerActions:
                props.renderMode === 'single-note-card' ? (
                    <Button
                        variant="link"
                        render={
                            <a
                                rel="noopener noreferrer"
                                data-feature-part="OpenInReaderLink"
                                href={readerPath}
                                target="_blank"
                                aria-label="Open in reader"
                                data-result-card-interactive="true"
                                onClick={(event) => {
                                    event.stopPropagation()
                                }}
                                className="inline-flex items-center justify-center"
                            />
                        }
                        className=""
                    >
                        Open in reader
                    </Button>
                ) : undefined,
            stickyMetadataFooter:
                props.renderMode === 'single-note-card' || undefined,
            footerHeader: hasLocalSaveFailed ? (
                <div
                    role="presentation"
                    data-feature-part="UnsavedNoteCardFooterHeader"
                    className="flex items-center justify-between gap-3 p-2"
                    data-testid="notes-list-unsaved-note-card-footer"
                    data-result-card-interactive="true"
                    onMouseDown={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => event.stopPropagation()}
                >
                    <div
                        data-feature-part="UnsavedNoteCardFooterText"
                        className="min-w-0"
                    >
                        There was an issue saving your note. We saved it to
                        local storage so you can retry
                    </div>
                    <Button
                        variant="outline"
                        size="default"
                        aria-label="Retry saving note"
                        loading={state.unsavedNotesRetryState === 'running'}
                        onClick={(event) => {
                            event.stopPropagation()
                            void logic.retryUnsavedNotes([note.id])
                        }}
                    >
                        {'Retry'}
                    </Button>
                </div>
            ) : undefined,
            onDelete: canEditNote ? () => logic.deleteNote(note.id) : undefined,
            customActionItems: canEditNote ? (
                <NotePrivacyDesktopAction note={note} logic={logic} />
            ) : undefined,
            customMobileActionItems: canEditNote ? (
                <NotePrivacyMobileAction note={note} logic={logic} />
            ) : undefined,
        }
    }
    const isResultEntityEditable = (entity: SearchResultEntity): boolean =>
        entity.type === 'annotation' &&
        canEditSelectedSource &&
        isAnnotationOwnedByCurrentUser(
            entity as AnnotationEntity,
            currentUserId,
        )
    const isSingleNoteCard = props.renderMode === 'single-note-card'
    const parentAnnotationContent =
        (isAnnotationRepliesMode || isSingleNoteCard) &&
        !isNamedEntitiesSection ? (
            <div
                data-feature-part="ParentAnnotationContainer"
                className="flex flex-none min-h-0 pt-2.5 w-full"
                data-testid="notes-parent-annotation-container"
            >
                <SearchComponent
                    contentEntitySet={{
                        key: `${selectedNotesRenderKey}:parent`,
                        ids: [resolvedContentEntityId],
                        updateMode: 'patch',
                    }}
                    contentEntitySetLoadState={
                        parentAnnotationContentEntitySetLoadState
                    }
                    hideSearchChrome
                    hideEndOfResultsFooter
                    displayContext={props.displayContext}
                    resultCardEditorContext="notes"
                    resultsListGapPx={NOTES_LIST_RESULTS_GAP_PX}
                    maxMountedVirtualResultItems={
                        NOTES_LIST_MAX_MOUNTED_RESULT_ITEMS
                    }
                    dashboardViewType={dashboardCardViewType}
                    renderNotesInline={false}
                    disableResultsScroll
                    currentContentEntityId={
                        annotationReferenceSuppressionContentEntityId
                    }
                    suppressedAnnotationReferenceEntityIds={
                        suppressedAnnotationReferenceEntityIds
                    }
                    relatedContentTypes={['annotation']}
                    onOpenNotes={handleOpenNestedNotes}
                    getResultCardOverrides={getResultCardOverrides}
                    isResultEntityEditable={isResultEntityEditable}
                    onDeleteResultEntity={(entityId) =>
                        logic.deleteNote(entityId)
                    }
                    forceExpandedContentEntityIds={
                        isSingleNoteCard ? [resolvedContentEntityId] : undefined
                    }
                    overrideChatThreadClick
                    forceSingleColumnCards
                    fullWidthSingleColumnCards={isSingleNoteCard}
                    disableResultCardActions={isSingleNoteCard}
                    renderLoadingState={() => <NotesListLoadingState />}
                />
            </div>
        ) : null
    const repliesContent = isNamedEntitiesSection ? (
        <NamedEntityAssociationsPanel
            contentEntityId={resolvedContentEntityId}
            associations={namedEntityAssociations}
            loadState={
                props.namedEntityAssociations != null
                    ? 'success'
                    : viewState.namedEntityAssociationsLoadState
            }
            loadError={viewState.namedEntityAssociationsLoadError}
            onSubmitFeedback={submitNamedEntityFeedback}
        />
    ) : shouldShowEmptyNotesPlaceholder ? (
        <div
            data-feature-part="ParentAnnotationContainer"
            className="flex flex-none min-h-0 pt-2.5 w-full"
            data-testid="notes-parent-annotation-container"
        >
            <EmptyNotesPlaceholder />
        </div>
    ) : shouldRenderNotesSearchList ? (
        <div
            data-feature-part="ScopedSearchListContainer"
            className={
                isAnnotationRepliesMode
                    ? 'flex flex-none min-h-0 w-full'
                    : 'flex flex-auto min-h-0 w-full'
            }
            data-testid={
                isAnnotationRepliesMode
                    ? 'notes-replies-container'
                    : 'notes-scroll-container'
            }
        >
            <SearchComponent
                contentEntitySet={{
                    key: selectedNotesRenderKey,
                    ids: noteIds,
                    updateMode: notesContentEntitySetUpdateMode,
                }}
                contentEntitySetLoadState={notesContentEntitySetLoadState}
                hideSearchChrome
                hideEndOfResultsFooter
                displayContext={props.displayContext}
                resultCardEditorContext="notes"
                resultsListGapPx={NOTES_LIST_RESULTS_GAP_PX}
                maxMountedVirtualResultItems={
                    NOTES_LIST_MAX_MOUNTED_RESULT_ITEMS
                }
                dashboardViewType={dashboardCardViewType}
                renderNotesInline={false}
                disableResultsScroll={isAnnotationRepliesMode}
                currentContentEntityId={
                    annotationReferenceSuppressionContentEntityId
                }
                suppressedAnnotationReferenceEntityIds={
                    suppressedAnnotationReferenceEntityIds
                }
                relatedContentTypes={['annotation']}
                onOpenNotes={handleOpenNestedNotes}
                getResultCardOverrides={getResultCardOverrides}
                isResultEntityEditable={isResultEntityEditable}
                onDeleteResultEntity={(entityId) => logic.deleteNote(entityId)}
                initialEditContentEntityId={props.initialEditNoteId}
                initialEditRequestKey={props.initialEditRequestKey}
                forceExpandedContentEntityIds={expandedNewlySavedNoteIds}
                overrideChatThreadClick
                forceSingleColumnCards
                renderLoadingState={() => <NotesListLoadingState />}
            />
        </div>
    ) : null

    const dialogBinding1 = useOverlay({
        kind: 'dialog',
        isOpen:
            props.onReferenceSearchStateChange == null &&
            referenceSearchRequest != null,
        onClose: closeReferenceSearch,
        documentSurface: context.shadowRoot != null ? 'injected' : 'owned',
    })
    const localReferenceSearchOverlay =
        props.onReferenceSearchStateChange == null &&
        referenceSearchRequest != null ? (
            <Dialog
                {...dialogBinding1.rootProps}
                {...dialogBinding1.modalProps}
            >
                <DialogPopup
                    portalProps={dialogBinding1.portalProps}
                    {...dialogBinding1.popupProps}
                    {...dialogBinding1.focusProps}
                    aria-label={'Find a reference'}
                    showCloseButton={false}
                    className="w-fit max-w-none"
                >
                    <div className="flex h-190 max-h-full w-280 max-w-full min-h-0 min-w-0 overflow-hidden max-md:h-full max-md:w-full">
                        <ReferenceSearchOverlaySurface
                            request={referenceSearchRequest}
                            dashboardOrientation={
                                window.innerWidth > window.innerHeight
                                    ? 'landscape'
                                    : 'portrait'
                            }
                            dashboardViewType={
                                props.dashboardViewType ?? 'desktop'
                            }
                            dashboardViewportWidth={window.innerWidth}
                            onClose={closeReferenceSearch}
                        />
                    </div>
                </DialogPopup>
            </Dialog>
        ) : null

    if (isSingleNoteCard) {
        return (
            <MemexReferenceEmbedModeContext.Provider value="inline-youtube">
                <AnnotationEditorReferenceSearchProvider
                    onReferenceSearchStateChange={
                        handleReferenceSearchStateChange
                    }
                >
                    <div
                        data-feature-part="SingleNoteCardContainer"
                        className="flex w-full min-w-0 min-h-screen min-h-dvh"
                        data-testid="single-note-card-surface"
                    >
                        {parentAnnotationContent}
                        <ConfirmationDialog
                            logic={logic.plugins.confirmation}
                        />
                    </div>
                </AnnotationEditorReferenceSearchProvider>
            </MemexReferenceEmbedModeContext.Provider>
        )
    }

    return (
        <AnnotationEditorReferenceSearchProvider
            onReferenceSearchStateChange={handleReferenceSearchStateChange}
        >
            <div
                data-feature-part="Container"
                role={isNotesTitleHidden ? 'region' : undefined}
                aria-label={isNotesTitleHidden ? 'Notes' : undefined}
                className="flex flex-col h-full overflow-hidden"
            >
                {localReferenceSearchOverlay}
                <ConfirmationDialog logic={logic.plugins.confirmation} />
                {shouldShowNamedEntitiesOption ? (
                    <Tabs
                        value={selectedSidebarSection}
                        onValueChange={(value) =>
                            setSelectedSidebarSection(
                                value as NotesSidebarSection,
                            )
                        }
                        className="mx-2 mt-2"
                    >
                        <TabsList
                            aria-label="Notes sections"
                            className="w-full"
                        >
                            <TabsTab
                                value="notes"
                                data-testid="notes-section-tab-notes"
                            >
                                Notes
                            </TabsTab>
                            <TabsTab
                                value="namedEntities"
                                data-testid="notes-section-tab-entities"
                            >
                                Entities
                            </TabsTab>
                        </TabsList>
                    </Tabs>
                ) : null}
                {isShareDisplayNameGateOpen ? (
                    <ShareDisplayNameGateOverlay
                        {...context}
                        isOpen={isShareDisplayNameGateOpen}
                        onCancel={() => {
                            setIsShareDisplayNameGateOpen(false)
                            setIsShareDropdownOpen(false)
                        }}
                        onSaved={shareLogic.createShareLinkAfterDisplayNameGate}
                    />
                ) : null}
                {isAnonymousDisplayNameGateOpen ? (
                    <ShareDisplayNameGateOverlay
                        {...context}
                        isOpen={isAnonymousDisplayNameGateOpen}
                        title="Enter your username"
                        displayNameRequiredError="Enter a username to continue."
                        onCancel={() => {
                            setIsAnonymousDisplayNameGateOpen(false)
                        }}
                        onSaved={() => {
                            setIsAnonymousDisplayNameGateOpen(false)
                        }}
                    />
                ) : null}
                {isNotesTitleHidden ? null : usesSidebarHeader ? (
                    <NotesSidebarHeader
                        title={sidebarHeaderTitle}
                        noteCount={loadedVisibleNoteCount}
                        canNavigateBack={props.canNavigateBack}
                        onNavigateBack={props.onNavigateBack}
                        exportControl={
                            shouldShowExportButton
                                ? renderExportControl(useCompactHeaderActions)
                                : null
                        }
                        setHeaderRowRef={setHeaderRowRef}
                    />
                ) : displayTitle ||
                  canShareCurrentContentEntity ||
                  props.canNavigateBack ||
                  shouldShowSourceDropdown ||
                  shouldShowExportButton ? (
                    <div
                        data-feature-part="HeaderRow"
                        className="flex items-center justify-between gap-2 p-2"
                        ref={setHeaderRowRef}
                    >
                        <div
                            data-feature-part="HeaderLeading"
                            className="flex items-center min-w-0 gap-2"
                        >
                            {props.canNavigateBack ? (
                                <Button
                                    variant="secondary"
                                    onClick={props.onNavigateBack}
                                >
                                    <ChevronLeftIcon
                                        size="16px"
                                        className="shrink-0"
                                    />
                                    {'Back'}
                                </Button>
                            ) : null}
                            {displayTitle ? (
                                <h3
                                    data-feature-part="Title"
                                    className="p-2 m-0"
                                >
                                    {displayTitle}
                                </h3>
                            ) : null}
                            {shouldShowSourceDropdown ? (
                                <>
                                    <LazyTooltip
                                        render={
                                            <Button
                                                variant="outline"
                                                size={
                                                    selectedSharedSource
                                                        ? 'default'
                                                        : 'sm'
                                                }
                                                ref={
                                                    setSourceDropdownButtonElement
                                                }
                                                onClick={() =>
                                                    logic.setSourceDropdownOpen(
                                                        !state.isSourceDropdownOpen,
                                                    )
                                                }
                                            >
                                                <ChevronDownIcon
                                                    size="16px"
                                                    className="shrink-0"
                                                />
                                                {selectedSourceButtonLabel}
                                            </Button>
                                        }
                                        side="top"
                                        align="center"
                                        sideOffset={4}
                                        content={'Select notes source'}
                                    />
                                    {state.isSourceDropdownOpen ? (
                                        <Popover
                                            {...popoverBinding3.rootProps}
                                            modal={false}
                                        >
                                            <PopoverPopup
                                                anchor={
                                                    sourceDropdownButtonElement
                                                }
                                                {...popoverBinding3.positionProps}
                                                portalProps={
                                                    popoverBinding3.portalProps
                                                }
                                                {...popoverBinding3.popupProps}
                                                {...popoverBinding3.focusProps}
                                                className="w-70"
                                            >
                                                <div
                                                    data-feature-part={
                                                        'NotesSourceListMenu'
                                                    }
                                                >
                                                    {sourceDropdownItems.map(
                                                        (item, index) => (
                                                            <Button
                                                                key={
                                                                    item.id ??
                                                                    index
                                                                }
                                                                variant="ghost"
                                                                disabled={
                                                                    item.disabled
                                                                }
                                                                aria-label={
                                                                    item.ariaLabel
                                                                }
                                                                title={
                                                                    item.title
                                                                }
                                                                data-testid={
                                                                    item.testId
                                                                }
                                                                onClick={
                                                                    item.onClick
                                                                }
                                                                aria-pressed={
                                                                    item.selected
                                                                }
                                                                className="w-full justify-start"
                                                                render={
                                                                    item.href
                                                                        ? (
                                                                              buttonProps,
                                                                          ) => (
                                                                              <a
                                                                                  {...buttonProps}
                                                                                  href={
                                                                                      item.href
                                                                                  }
                                                                                  target={
                                                                                      item.target
                                                                                  }
                                                                                  rel={
                                                                                      item.rel
                                                                                  }
                                                                                  aria-label={
                                                                                      item.title
                                                                                  }
                                                                              >
                                                                                  {
                                                                                      buttonProps.children
                                                                                  }
                                                                              </a>
                                                                          )
                                                                        : undefined
                                                                }
                                                            >
                                                                <>
                                                                    {item.iconComponent ??
                                                                        (item.icon ? (
                                                                            <SourceIcon
                                                                                icon={
                                                                                    item.icon
                                                                                }
                                                                                originalImage={
                                                                                    item.iconOriginalImage
                                                                                }
                                                                            />
                                                                        ) : null)}
                                                                    <span>
                                                                        {item.content ??
                                                                            item.label}
                                                                    </span>
                                                                    {
                                                                        item.endAdornment
                                                                    }
                                                                </>
                                                            </Button>
                                                        ),
                                                    )}
                                                </div>
                                            </PopoverPopup>
                                        </Popover>
                                    ) : null}
                                </>
                            ) : null}
                            {!displayTitle && !shouldShowSourceDropdown ? (
                                <div
                                    data-feature-part="HeaderSpacer"
                                    className="min-w-0"
                                />
                            ) : null}
                        </div>
                        <div
                            data-feature-part="HeaderActions"
                            className="flex items-center justify-end gap-2"
                        >
                            {shouldShowExportButton
                                ? renderExportControl(useCompactHeaderActions)
                                : null}
                            {canShareCurrentContentEntity ? (
                                <>
                                    <LazyTooltip
                                        render={
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                ref={setShareButtonElement}
                                                onClick={
                                                    shareLogic.openShareDropdown
                                                }
                                            >
                                                <Share2Icon
                                                    size="16px"
                                                    className="shrink-0"
                                                />
                                                {'Share'}
                                            </Button>
                                        }
                                        side="top"
                                        align="center"
                                        sideOffset={4}
                                        content={'Share notes'}
                                    />
                                    {isShareDropdownOpen ? (
                                        <Popover
                                            {...popoverBinding4.rootProps}
                                            modal={false}
                                        >
                                            <PopoverPopup
                                                anchor={shareButtonElement}
                                                {...popoverBinding4.positionProps}
                                                portalProps={
                                                    popoverBinding4.portalProps
                                                }
                                                {...popoverBinding4.popupProps}
                                                {...popoverBinding4.focusProps}
                                                className="w-80 overflow-hidden"
                                            >
                                                <ShareDropdownOverlayContent
                                                    shareState={shareState}
                                                    shareLink={shareLink}
                                                    shareError={shareError}
                                                    sharePermission={
                                                        sharePermission
                                                    }
                                                    shareTitleInput={
                                                        shareTitleInput
                                                    }
                                                    shareGrants={shareGrants}
                                                    isShareInviteCopied={
                                                        isShareInviteCopied
                                                    }
                                                    isShareInviteRoleMenuOpen={
                                                        isShareInviteRoleMenuOpen
                                                    }
                                                    isSharePermissionSaving={
                                                        isSharePermissionSaving
                                                    }
                                                    isShareTitleSaving={
                                                        isShareTitleSaving
                                                    }
                                                    removingGrantUserId={
                                                        removingGrantUserId
                                                    }
                                                    shareInviteRoleButtonElement={
                                                        shareInviteRoleButtonElement
                                                    }
                                                    setShareInviteRoleButtonElement={
                                                        setShareInviteRoleButtonElement
                                                    }
                                                    portalContainer={
                                                        context.shadowRoot ??
                                                        undefined
                                                    }
                                                    setShareTitleInput={
                                                        setShareTitleInput
                                                    }
                                                    shareLogic={shareLogic}
                                                    setShareInviteRoleMenuOpen={
                                                        setIsShareInviteRoleMenuOpen
                                                    }
                                                />
                                            </PopoverPopup>
                                        </Popover>
                                    ) : null}
                                </>
                            ) : null}
                        </div>
                    </div>
                ) : null}
                {shouldShowAnonymousUserHeader ? (
                    <div
                        data-feature-part="AnonymousUserHeaderRow"
                        className="hidden items-center justify-between gap-2"
                        data-testid="notes-list-anonymous-user-header"
                    >
                        <div
                            data-feature-part="AnonymousUserIdentity"
                            className="flex items-center min-w-0 gap-2"
                        >
                            <Avatar
                                aria-label="Anonymous User"
                                data-testid="notes-list-anonymous-user-avatar"
                            >
                                <AvatarFallback>AU</AvatarFallback>
                            </Avatar>
                            <span
                                data-feature-part="AnonymousUserName"
                                className="min-w-0 overflow-hidden text-ellipsis"
                            >
                                Anonymous User
                            </span>
                        </div>
                        <LazyTooltip
                            render={
                                <Button
                                    variant="ghost"
                                    size="xs"
                                    onClick={() =>
                                        setIsAnonymousDisplayNameGateOpen(true)
                                    }
                                >
                                    <SquarePenIcon
                                        size="16px"
                                        className="shrink-0"
                                    />
                                    {'edit'}
                                </Button>
                            }
                            side="top"
                            align="center"
                            sideOffset={4}
                            content={'Edit name'}
                        />
                    </div>
                ) : null}
                <div
                    data-feature-part="NotesBodyScrollRegion"
                    className="relative flex flex-auto flex-col min-h-0"
                    data-testid="notes-body-scroll-region"
                >
                    {parentAnnotationContent}
                    {notesComposer}
                    {isNotesTitleHidden && shouldShowExportButton ? (
                        <div className="flex flex-none justify-end px-2 pb-2">
                            {renderExportControl(true)}
                        </div>
                    ) : null}
                    {repliesContent}
                </div>
            </div>
        </AnnotationEditorReferenceSearchProvider>
    )
}

const NotesListLoadingState = () => (
    <div
        data-feature-part="NotesListLoadingStateContainer"
        className="flex flex-1 items-center justify-center min-h-30 w-full"
        role="status"
        aria-label="Loading notes"
    >
        <Spinner role="status" aria-label="Loading" />
    </div>
)

function isXUrl(url: string | undefined): boolean {
    if (!url) {
        return false
    }
    try {
        const hostname = new URL(url).hostname.toLowerCase()
        return (
            hostname === 'x.com' ||
            hostname.endsWith('.x.com') ||
            hostname === 'twitter.com' ||
            hostname.endsWith('.twitter.com')
        )
    } catch {
        return false
    }
}
