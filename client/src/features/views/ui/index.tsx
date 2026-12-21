import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { Badge } from '@/features/core/ui/coss/badge'
import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import { Input as TextField } from '@/features/core/ui/coss/input'
import { focusOnMount } from '@/features/core/ui/focus-on-mount'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    Alert as ConsolidatedAlert,
    AlertDescription,
} from '@/features/core/ui/coss/alert'
import { ConfirmationDialog } from '@/features/core/ui/components/confirmation-dialog'

import { Fragment, type ComponentType, type MouseEvent } from 'react'
import EmojiPicker, { type EmojiClickData } from '@/features/emoji-picker/ui'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { Textarea as TextArea } from '@/features/core/ui/coss/textarea'
import {
    RulesDesigner,
    type RuleConditionKind,
} from '@/features/core/ui/components/rules-designer'
import { Dialog, DialogPopup } from '@/features/core/ui/coss/dialog'

import type { ViewExpression } from '@app/common/features/views/types'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import {
    getMemexUserAvatarUrl,
    MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
} from '@/utils/user-avatar-url'
import { useResolvedImageCandidateWithBgModules } from '@/features/image-support/ui/use-resolved-image-candidate'
import { ViewShareModal } from './view-share-modal'
import { MobileBottomSheetPortal } from '@/features/mobile-bottom-sheet'
import type { ShareDisplayNameGateOverlayProps } from '@/features/user-profile/ui/share-display-name-gate/types'
import type { ViewsRouteProps } from '../types'
import { ViewsRouteLogic, type ViewsRouteState } from './views-route-logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    CheckIcon,
    CircleXIcon,
    CopyIcon,
    EyeIcon,
    XIcon,
} from '@/features/icons'

const VIEW_RULE_KINDS: RuleConditionKind[] = [
    'keyword',
    'contentType',
    'tag',
    'created',
]
function getTagLabel(tagId: string, tagById: Map<string, TagEntity>): string {
    return tagById.get(tagId)?.name ?? tagId
}
function getLeafLabel(
    expression: Exclude<ViewExpression, { type: 'group' | 'not' }>,
    tagById: Map<string, TagEntity>,
): string {
    if (expression.type === 'query') {
        return `search:${expression.text}`
    }
    if (expression.type === 'tag') {
        return `tag:${getTagLabel(expression.tagId, tagById)}`
    }
    if (expression.type === 'contentType') {
        return `type:${expression.contentType}`
    }
    if (expression.type === 'library') {
        return 'source:My Library'
    }
    if (expression.type === 'aiFilter') {
        return `AI:${expression.aiFilterId}`
    }

    return `time:${expression.start ?? '*'}..${expression.end ?? '*'}`
}
export function ViewExpressionInline(props: {
    expression: ViewExpression
    tagById: Map<string, TagEntity>
    includeTestIds?: boolean
}) {
    const expression = props.expression
    if (
        expression.type === 'query' ||
        expression.type === 'tag' ||
        expression.type === 'contentType' ||
        expression.type === 'time' ||
        expression.type === 'library' ||
        expression.type === 'aiFilter'
    ) {
        return (
            <Badge
                data-testid={
                    props.includeTestIds === false
                        ? undefined
                        : 'view-query-pill'
                }
                className={cn(
                    '',
                    'inline-flex items-center max-w-55 min-h-6 overflow-hidden whitespace-nowrap',
                    undefined,
                )}
            >
                {getLeafLabel(expression, props.tagById)}
            </Badge>
        )
    }

    if (expression.type === 'not') {
        return (
            <span
                className={cn(
                    '',
                    'inline-flex items-center gap-1 min-w-0 overflow-hidden whitespace-nowrap',
                    undefined,
                )}
            >
                <span>NOT</span>
                <span>(</span>
                <ViewExpressionInline
                    expression={expression.child}
                    tagById={props.tagById}
                    includeTestIds={props.includeTestIds}
                />
                <span>)</span>
            </span>
        )
    }

    // Render only recognized expression types.
    if (expression.type !== 'group') {
        return null
    }

    return (
        <span
            className={cn(
                '',
                'inline-flex items-center gap-1 min-w-0 overflow-hidden whitespace-nowrap',
                undefined,
            )}
        >
            <span>{expression.operator}</span>
            <span>(</span>
            {expression.children.map((child, index) => (
                <Fragment key={index}>
                    {index > 0 && <span>,</span>}
                    <ViewExpressionInline
                        expression={child}
                        tagById={props.tagById}
                        includeTestIds={props.includeTestIds}
                    />
                </Fragment>
            ))}
            <span>)</span>
        </span>
    )
}
export function ViewsRoute({
    ShareDisplayNameGateOverlay,
    ...props
}: ViewsRouteProps & {
    ShareDisplayNameGateOverlay: ComponentType<ShareDisplayNameGateOverlayProps>
}) {
    const tagsState = useLogicState(props.globalLogic.plugins.tags)
    const globalState = useLogicState(props.globalLogic)
    const tagEntities = tagsState.tagEntities
    const hasCurrentUser = globalState.user != null
    const currentUserId = globalState.user?.id
    const currentUserName = globalState.user?.name
    const currentUserMemexHandle = globalState.user?.memexHandle
    const publicUserProfilesById = globalState.publicUserProfilesById
    const isMobile = (globalState as { isMobile?: boolean }).isMobile
    const { logic, state } = useLogic({
        LogicClass: ViewsRouteLogic,
        deps: {
            services: props.services,
            globalReader: props.globalLogic.reader,
            viewsReader: props.globalLogic.plugins.views.reader,
            events: props.globalLogic.events,
            bgModules: props.bgModules,
            storage: props.storage,
        },
        inputs: {
            openRequest: props.openRequest,
            onOpenRequestHandled: props.onOpenRequestHandled,
        },
    })
    const currentUserPublicProfile = currentUserId
        ? (publicUserProfilesById?.[currentUserId.trim()] ?? null)
        : null
    const rawDisplayName =
        currentUserName?.trim() || currentUserPublicProfile?.name?.trim()
    const userDisplayName = rawDisplayName || 'Anonymous User'
    const userInitial =
        rawDisplayName?.charAt(0) || userDisplayName.charAt(0) || '?'
    const rawUsername =
        currentUserMemexHandle?.trim() ||
        currentUserPublicProfile?.socials.memex?.trim()
    const profileAvatarUrl = currentUserId
        ? getMemexUserAvatarUrl(currentUserId, props.services.runtimeConfig)
        : undefined
    const { resolvedSrc: profileAvatarSrc } =
        useResolvedImageCandidateWithBgModules(
            profileAvatarUrl,
            props.bgModules,
            {
                maxAgeMs: MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
            },
        )
    const sharingIdentity = hasCurrentUser
        ? {
              displayName: userDisplayName,
              username: rawUsername
                  ? rawUsername.startsWith('@')
                      ? rawUsername
                      : `@${rawUsername}`
                  : '',
              avatarSrc: profileAvatarSrc,
              fallbackInitial: userInitial.toUpperCase(),
          }
        : null

    const tagById = new Map(
        Object.values(tagEntities ?? {}).map(
            (tag) => [tag.id, tag] as [string, TagEntity],
        ),
    )
    const ruleTags = Object.values(tagEntities ?? {}).map((tag) => ({
        id: tag.id,
        name: tag.name,
    }))
    const mobileSheetPortalContainer =
        typeof document === 'undefined'
            ? null
            : (props.shadowRoot ?? document.body)
    const renderCreateViewEditor = () => {
        const isCreateModalDirty = logic.isCreateModalDirty(state)
        const hasTitleDraft = state.titleDraft.trim().length > 0

        return (
            <>
                {state.createError ? (
                    <ConsolidatedAlert
                        role="alert"
                        variant="error"
                        className="mx-4 mt-4 w-auto flex-none"
                    >
                        <CircleXIcon aria-hidden="true" />
                        <AlertDescription>{state.createError}</AlertDescription>
                    </ConsolidatedAlert>
                ) : null}
                <div
                    className={cn(
                        'flex-none min-w-0 flex items-center justify-between gap-3 pt-6 pr-4 pb-4 pl-4',
                        undefined,
                    )}
                >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                        <ButtonComponent
                            aria-label={'Choose view favicon'}
                            onClick={(event: MouseEvent<HTMLButtonElement>) =>
                                logic.openFaviconPicker(event.currentTarget)
                            }
                            size={'icon'}
                            className={cn(
                                'whitespace-normal inline-flex items-center justify-center flex-none',
                            )}
                            variant={'ghost'}
                        >
                            {state.faviconDraft.trim() || (
                                <EyeIcon size="18px" className="shrink-0" />
                            )}
                        </ButtonComponent>
                        <TextField
                            ref={focusOnMount}
                            value={state.titleDraft}
                            placeholder={'Name'}
                            aria-label="View name"
                            className="min-w-0 flex-auto"
                            onChange={(event) =>
                                logic.setTitleDraft(event.target.value)
                            }
                        />
                    </div>
                    <div
                        className={cn(
                            'flex items-center gap-3 flex-none',
                            undefined,
                        )}
                    >
                        {state.editingViewId ? (
                            <ButtonComponent
                                aria-label="Delete view"
                                size="sm"
                                variant={'destructive-outline'}
                                loading={
                                    state.deletingViewId === state.editingViewId
                                }
                                disabled={state.createState === 'running'}
                                onClick={() => void logic.deleteEditingView()}
                            >
                                {'Delete'}
                            </ButtonComponent>
                        ) : null}
                        <ButtonComponent
                            size="sm"
                            loading={state.createState === 'running'}
                            disabled={
                                !isCreateModalDirty ||
                                !hasTitleDraft ||
                                state.createState === 'running'
                            }
                            onClick={() => void logic.createView()}
                            variant={'default'}
                        >
                            {state.editingViewId ? 'Save' : 'Create'}
                        </ButtonComponent>
                        {!isMobile && (
                            <ButtonComponent
                                aria-label="Close"
                                onClick={logic.closeCreateModal}
                                variant={'ghost'}
                                size="icon-sm"
                            >
                                <XIcon className="shrink-0" />
                            </ButtonComponent>
                        )}
                    </div>
                </div>
                <ScrollArea className={'flex flex-col flex-auto min-w-0'}>
                    <div
                        className={
                            'flex flex-col gap-4 overflow-x-clip pt-1 pr-4 pb-8 pl-4 max-sm:pb-6'
                        }
                    >
                        <div className={cn('flex flex-col gap-2')}>
                            <TextArea
                                value={state.descriptionDraft}
                                placeholder="Description"
                                aria-label="Description"
                                rows={3}
                                onChange={(event) =>
                                    logic.setDescriptionDraft(
                                        event.target.value,
                                    )
                                }
                            />
                        </div>
                        <div className="pt-4">
                            <RulesDesigner
                                title="Set rules"
                                emptyLabel="Everything in your library"
                                value={state.rulesExpression}
                                kinds={VIEW_RULE_KINDS}
                                tags={ruleTags}
                                onChange={logic.setRulesExpression}
                                onTextErrorChange={logic.setRulesTextError}
                            />
                        </div>
                    </div>
                </ScrollArea>
            </>
        )
    }

    const dialogBinding2 = useOverlay({
        kind: 'dialog',
        isOpen: state.isCreateModalOpen && !isMobile,
        onClose: logic.discardCreateModal,
        portalContainer: props.portalRoot ?? undefined,
        shouldClose: logic.requestCloseCreateModal,
    })
    const renderCreateViewOverlay = () => {
        if (!state.isCreateModalOpen) {
            return null
        }

        if (isMobile && mobileSheetPortalContainer != null) {
            return (
                <>
                    <MobileBottomSheetPortal
                        portalContainer={mobileSheetPortalContainer}
                        ariaLabel="Add View"
                        panelHeight="90vh"
                        contentVariant="content"
                        bodyPadding="none"
                        onClose={logic.closeCreateModal}
                    >
                        <div className="relative flex flex-auto flex-col min-h-0">
                            {renderCreateViewEditor()}
                        </div>
                    </MobileBottomSheetPortal>
                </>
            )
        }

        return (
            <Dialog
                {...dialogBinding2.rootProps}
                {...dialogBinding2.modalProps}
            >
                <DialogPopup
                    portalProps={dialogBinding2.portalProps}
                    {...dialogBinding2.popupProps}
                    {...dialogBinding2.focusProps}
                    aria-label="Details"
                    showCloseButton={false}
                    className="w-fit max-w-full"
                >
                    <div
                        className={cn(
                            'relative flex flex-col min-w-0 w-215 max-w-full h-215 max-h-full overflow-hidden max-md:w-full max-md:h-full max-md:max-h-none',
                        )}
                    >
                        {renderCreateViewEditor()}
                    </div>
                </DialogPopup>
            </Dialog>
        )
    }

    const popoverBinding2 = useOverlay({
        kind: 'popover',
        targetRef: state.faviconPickerTarget,
        placement: 'bottom-start',
        onClose: logic.closeFaviconPicker,
        overlayId: 'view-favicon-picker',
        isOpen: state.faviconPickerTarget != null,
    })
    return (
        <>
            <ConfirmationDialog logic={logic.plugins.confirmation} />
            {renderCreateViewOverlay()}
            {state.isShareModalOpen ? (
                <ViewShareModal
                    view={logic.getSharingView(state)}
                    sharingIdentity={sharingIdentity}
                    links={logic.getSharingLinks(logic.getSharingView(state))}
                    accessMode={state.shareAccessMode}
                    shareUrl={state.shareUrl}
                    creationState={
                        state.sharingIdentityState === 'running'
                            ? 'running'
                            : state.shareCreationState
                    }
                    errorMessage={
                        state.shareCreationError ??
                        state.sharingIdentityError ??
                        state.deleteSharedViewLinkError
                    }
                    isPublic={state.isSharingViewPublic}
                    keylessUrl={logic.getSharingViewKeylessUrl(state)}
                    publicAccessState={state.sharePublicAccessState}
                    publicAccessError={state.sharePublicAccessError}
                    onPublicChange={logic.setSharingViewPublic}
                    deletingSharedViewLinkId={state.deletingSharedViewLinkId}
                    copiedSharedViewLinkId={state.copiedSharedViewLinkId}
                    onAccessModeChange={logic.setShareAccessMode}
                    onCreateLink={logic.createSharedViewLinkWithDisplayNameGate}
                    onCopyLink={logic.copyExistingSharedViewLink}
                    onDeleteLink={logic.deleteSharedViewLink}
                    buildLinkUrl={logic.buildPublicViewUrl}
                    onEditSharingIdentity={props.onEditSharingIdentity}
                    onClose={logic.closeShareModal}
                    portalRoot={props.portalRoot}
                />
            ) : null}
            {state.isShareDisplayNameGateOpen ? (
                <ShareDisplayNameGateOverlay
                    {...props}
                    isOpen={state.isShareDisplayNameGateOpen}
                    onCancel={logic.closeShareDisplayNameGate}
                    onSaved={logic.createSharedViewLinkAfterDisplayNameGate}
                />
            ) : null}
            {state.faviconPickerTarget != null && (
                <Popover {...popoverBinding2.rootProps} modal={false}>
                    <PopoverPopup
                        anchor={state.faviconPickerTarget}
                        {...popoverBinding2.positionProps}
                        portalProps={popoverBinding2.portalProps}
                        {...popoverBinding2.popupProps}
                        {...popoverBinding2.focusProps}
                        className="w-88"
                    >
                        <div
                            role="presentation"
                            onClick={(event) => event.stopPropagation()}
                            className={cn('p-2 bg-card', undefined)}
                        >
                            <EmojiPicker
                                onEmojiClick={(emojiData: EmojiClickData) => {
                                    logic.selectFavicon(emojiData.emoji)
                                }}
                            />
                        </div>
                    </PopoverPopup>
                </Popover>
            )}
        </>
    )
}
