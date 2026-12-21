import { ViewSharingOverlayLogic } from './view-sharing-overlay-logic'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import {
    Avatar,
    AvatarImage,
    AvatarFallback,
} from '@/features/core/ui/coss/avatar'
import {
    Field,
    FieldLabel,
    FieldDescription,
} from '@/features/core/ui/coss/field'
import { Switch } from '@/features/core/ui/coss/switch'
import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import {
    Select,
    SelectTrigger,
    SelectValue,
    SelectPopup,
    SelectItem,
} from '@/features/core/ui/components/responsive-select'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Alert as ConsolidatedAlert } from '@/features/core/ui/coss/alert'
import { useLogic } from '@/features/core/logic/use-logic'
import { Dialog, DialogPopup } from '@/features/core/ui/coss/dialog'
import type {
    ViewListItem,
    ViewSharingLinkListItem,
} from '@app/common/features/views/types'
import type { ViewsRouteLogic, ViewsRouteState } from './views-route-logic'
import { CheckIcon, XIcon } from '@/features/icons'
import { ViewShareLinksList } from './view-share-links-list'

const viewOverlayDeps = {}

export function ViewShareModal(props: {
    view: ViewListItem | null
    sharingIdentity: {
        displayName: string
        username: string
        avatarSrc?: string
        fallbackInitial: string
    } | null
    links: ViewSharingLinkListItem[]
    accessMode: ViewsRouteState['shareAccessMode']
    shareUrl?: string
    creationState: ViewsRouteState['shareCreationState']
    errorMessage: string | null
    isPublic: boolean
    keylessUrl: string | null
    publicAccessState: ViewsRouteState['sharePublicAccessState']
    publicAccessError: string | null
    onPublicChange: ViewsRouteLogic['setSharingViewPublic']
    deletingSharedViewLinkId: string | null
    copiedSharedViewLinkId: string | null
    onAccessModeChange: ViewsRouteLogic['setShareAccessMode']
    onCreateLink: ViewsRouteLogic['createSharedViewLinkWithDisplayNameGate']
    onCopyLink: ViewsRouteLogic['copyExistingSharedViewLink']
    onDeleteLink: ViewsRouteLogic['deleteSharedViewLink']
    buildLinkUrl: ViewsRouteLogic['buildPublicViewUrl']
    onEditSharingIdentity?: () => void
    onClose: ViewsRouteLogic['closeShareModal']
    portalRoot?: HTMLElement | ShadowRoot | null
}) {
    const { logic: sharingOverlayLogic, state: sharingOverlayState } = useLogic(
        {
            LogicClass: ViewSharingOverlayLogic,
            deps: viewOverlayDeps,
        },
    )
    const selectOverlay1Open = sharingOverlayState.accessModeOpen
    const selectOverlay1SetOpen = sharingOverlayLogic.setAccessModeOpen
    const selectOverlay1 = useResponsiveOverlay({
        kind: 'select',
        isOpen: selectOverlay1Open,
        portalContainer: props.portalRoot ?? undefined,
        onClose: () => selectOverlay1SetOpen(false),
    })
    const dialogBinding0 = useOverlay({
        kind: 'dialog',
        isOpen: props.view != null,
        onClose: props.onClose,
        portalContainer: props.portalRoot ?? undefined,
    })
    if (props.view == null) {
        return null
    }

    return (
        <Dialog {...dialogBinding0.rootProps} {...dialogBinding0.modalProps}>
            <DialogPopup
                portalProps={dialogBinding0.portalProps}
                {...dialogBinding0.popupProps}
                {...dialogBinding0.focusProps}
                aria-label="Details"
                showCloseButton={false}
                className="w-fit max-w-full"
            >
                <div
                    className={cn(
                        'flex flex-col w-205 max-w-full max-h-full min-h-105 overflow-hidden',
                    )}
                >
                    <div
                        className={cn(
                            'flex items-start justify-between gap-4 pt-6 pr-6 pb-4 pl-6',
                        )}
                    >
                        <div className={cn('flex min-w-0 flex-col gap-2')}>
                            {props.sharingIdentity ? (
                                <div
                                    className={cn(
                                        'flex min-w-0 items-center gap-2',
                                    )}
                                >
                                    <div>
                                        <span>You're sharing as</span>
                                        <span
                                            className={cn(
                                                'inline-flex items-center mx-1',
                                            )}
                                        >
                                            <Avatar
                                                className={cn(
                                                    'relative inline-flex w-5.5 h-5.5 shrink-0 overflow-hidden ml-1 mr-1.5',
                                                )}
                                            >
                                                <AvatarImage
                                                    src={
                                                        props.sharingIdentity
                                                            .avatarSrc ??
                                                        undefined
                                                    }
                                                    alt={
                                                        props.sharingIdentity
                                                            .displayName
                                                    }
                                                />
                                                <AvatarFallback>
                                                    {
                                                        props.sharingIdentity
                                                            .fallbackInitial
                                                    }
                                                </AvatarFallback>
                                            </Avatar>
                                            {props.sharingIdentity.displayName}
                                        </span>
                                        {props.sharingIdentity.username ? (
                                            <span>
                                                {props.sharingIdentity.username}
                                            </span>
                                        ) : null}
                                    </div>
                                    {props.onEditSharingIdentity ? (
                                        <ButtonComponent
                                            size="xs"
                                            onClick={() => {
                                                props.onClose()
                                                props.onEditSharingIdentity?.()
                                            }}
                                            variant={'outline'}
                                        >
                                            {'edit'}
                                        </ButtonComponent>
                                    ) : null}
                                </div>
                            ) : null}
                            <h2>Share "{props.view.title}"</h2>
                        </div>
                        <ButtonComponent
                            aria-label="Close sharing modal"
                            onClick={props.onClose}
                            variant={'ghost'}
                            size="icon-sm"
                        >
                            <XIcon className="shrink-0" />
                        </ButtonComponent>
                    </div>
                    <div
                        className={cn(
                            'flex items-center gap-3 pt-0 pr-6 pb-4 pl-6 max-sm:flex-col max-sm:items-stretch',
                        )}
                    >
                        <Select<string | number>
                            {...selectOverlay1.rootProps}
                            {...selectOverlay1.modalProps}
                            open={selectOverlay1Open}
                            onOpenChange={(open, details) =>
                                sharingOverlayLogic.changeAccessModeOpen(
                                    open,
                                    details,
                                    selectOverlay1.rootProps.onOpenChange,
                                )
                            }
                            value={
                                props.accessMode ??
                                [
                                    {
                                        label: 'Read Access',
                                        value: 'public_link',
                                    },
                                    {
                                        label: 'Collaboration Access',
                                        value: 'public_link_contribute',
                                    },
                                ][0]?.value ??
                                null
                            }
                            items={[
                                {
                                    label: 'Read Access',
                                    value: 'public_link',
                                },
                                {
                                    label: 'Collaboration Access',
                                    value: 'public_link_contribute',
                                },
                            ]}
                            onValueChange={(value: string | number | null) =>
                                sharingOverlayLogic.selectAccessMode(
                                    value,
                                    props.onAccessModeChange,
                                )
                            }
                            disabled={undefined}
                        >
                            <div className={cn('min-w-0 flex-1')}>
                                <SelectTrigger
                                    aria-label={'Sharing permission'}
                                    aria-labelledby={undefined}
                                    size="default"
                                >
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectPopup
                                    {...selectOverlay1.positionProps}
                                    portalProps={selectOverlay1.portalProps}
                                    aria-label="Sharing permission"
                                    {...selectOverlay1.popupProps}
                                    {...selectOverlay1.focusProps}
                                    alignItemWithTrigger={false}
                                >
                                    {[
                                        {
                                            label: 'Read Access',
                                            value: 'public_link',
                                        },
                                        {
                                            label: 'Collaboration Access',
                                            value: 'public_link_contribute',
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
                        <ButtonComponent
                            loading={props.creationState === 'running'}
                            disabled={props.creationState === 'running'}
                            onClick={() => void props.onCreateLink()}
                            variant={'default'}
                            className="shrink-0"
                        >
                            {props.copiedSharedViewLinkId === 'created-link' ? (
                                <CheckIcon className="shrink-0" />
                            ) : null}
                            {props.copiedSharedViewLinkId === 'created-link'
                                ? 'Copied Link'
                                : 'Create Link'}
                        </ButtonComponent>
                    </div>
                    {props.errorMessage ? (
                        <ConsolidatedAlert variant={'error'} role="status">
                            {props.errorMessage}
                        </ConsolidatedAlert>
                    ) : null}
                    {props.view.accessRole === 'owner' ? (
                        <Field className="mx-6 mb-4">
                            <div className="flex w-full items-center justify-between gap-4">
                                <FieldLabel>{'Open without a key'}</FieldLabel>
                                <Switch
                                    checked={props.isPublic}
                                    disabled={
                                        props.publicAccessState === 'running'
                                    }
                                    onCheckedChange={(enabled) =>
                                        void props.onPublicChange(enabled)
                                    }
                                    aria-label={'Open without a key'}
                                />
                            </div>
                            {props.keylessUrl ? (
                                <FieldDescription>
                                    {`When on, anyone with ${props.keylessUrl} can open this View without signing in.`}
                                </FieldDescription>
                            ) : null}
                        </Field>
                    ) : null}
                    {props.publicAccessError ? (
                        <ConsolidatedAlert variant={'error'} role="status">
                            {props.publicAccessError}
                        </ConsolidatedAlert>
                    ) : null}
                    <ViewShareLinksList
                        view={props.view}
                        links={props.links}
                        deletingSharedViewLinkId={
                            props.deletingSharedViewLinkId
                        }
                        copiedSharedViewLinkId={props.copiedSharedViewLinkId}
                        onCopyLink={props.onCopyLink}
                        onDeleteLink={props.onDeleteLink}
                        buildLinkUrl={props.buildLinkUrl}
                    />
                </div>
            </DialogPopup>
        </Dialog>
    )
}
