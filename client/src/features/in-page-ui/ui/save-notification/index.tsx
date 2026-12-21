import { useOverlay } from '@/features/core/ui/components/overlay'
import {
    Card,
    CardAction,
    CardHeader,
    CardPanel,
    CardTitle,
} from '@/features/core/ui/coss/card'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Suspense, type CSSProperties, type FC } from 'react'

import { OverlayDialog } from '@/features/core/ui/components/overlay-dialog'
import { KeyDisplay } from '@/features/core/ui/components/key-display'
import { Button } from '@/features/core/ui/coss/button'
import { SourceIcon } from '@/features/icons/source-icon'
import type { IconSource } from '@/features/icons/types'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import type { KeyboardShortcut } from '@app/common/features/users/types'

import type {
    SaveNotificationState,
    SaveNotificationTagPickerState,
} from '@/features/global-ui-state/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    SAVE_NOTIFICATION_TAG_PICKER_Z_INDEX,
    SaveNotificationLogic,
} from './save-notification-logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { CheckIcon, CircleAlertIcon, TagIcon, XIcon } from '@/features/icons'

export interface SaveNotificationProps {
    notification?: SaveNotificationState
    onClose?: () => void
    onAddCredits?: () => void
    tagPicker?: SaveNotificationTagPickerState
    onAddTag?: () => void
    onTagSelected?: (tag: TagEntity) => void
    onCloseTagPicker?: () => void
    onInteractionChange?: (kind: 'hover' | 'focus', active: boolean) => void
    tagShortcut?: KeyboardShortcut
}

type NotificationCopy = {
    icon: IconSource
    label: string
    iconColor?: 'success' | 'error'
    renderAsOriginalImage?: boolean
}

const copyByTypeAndStatus: Record<
    SaveNotificationState['type'],
    Partial<Record<SaveNotificationState['status'], NotificationCopy>>
> = {
    image: {
        saving: {
            icon: 'memexIconOnly',
            label: 'Saving Image to Memex',
            renderAsOriginalImage: true,
        },
        success: {
            icon: CheckIcon,
            label: 'Saved to Memex',
            iconColor: 'success',
        },
        error: {
            icon: CircleAlertIcon,
            label: 'Error saving image',
            iconColor: 'error',
        },
    },
    tweet: {
        saving: {
            icon: 'twitterLogo',
            label: 'Saving Tweet to Memex',
            renderAsOriginalImage: true,
        },
        success: {
            icon: CheckIcon,
            label: 'Saved Tweet to Memex',
            iconColor: 'success',
        },
        error: {
            icon: CircleAlertIcon,
            label: 'Error saving Tweet',
            iconColor: 'error',
        },
    },
    tiktok: {
        saving: {
            icon: 'tiktokLogo',
            label: 'Saving Tiktok to Memex',
            renderAsOriginalImage: true,
        },
        success: {
            icon: CheckIcon,
            label: 'Saved Tiktok to Memex',
            iconColor: 'success',
        },
        error: {
            icon: CircleAlertIcon,
            label: 'Error saving Tiktok',
            iconColor: 'error',
        },
    },
    facebook: {
        saving: {
            icon: 'facebook',
            label: 'Saving Facebook Reel to Memex',
            renderAsOriginalImage: true,
        },
        success: {
            icon: CheckIcon,
            label: 'Saved Facebook Reel to Memex',
            iconColor: 'success',
        },
        error: {
            icon: CircleAlertIcon,
            label: 'Error saving Facebook Reel',
            iconColor: 'error',
        },
    },
    youtubeShorts: {
        saving: {
            icon: 'youtubeLogo',
            label: 'Saving YouTube Short to Memex',
            renderAsOriginalImage: true,
        },
        success: {
            icon: CheckIcon,
            label: 'Saved YouTube Short to Memex',
            iconColor: 'success',
        },
        error: {
            icon: CircleAlertIcon,
            label: 'Error saving YouTube Short',
            iconColor: 'error',
        },
    },
    instagram: {
        saving: {
            icon: 'instagramLogo',
            label: 'Saving Instagram to Memex',
            renderAsOriginalImage: true,
        },
        success: {
            icon: CheckIcon,
            label: 'Saved Instagram to Memex',
            iconColor: 'success',
        },
        error: {
            icon: CircleAlertIcon,
            label: 'Error saving Instagram',
            iconColor: 'error',
        },
    },
    linkedin: {
        saving: {
            icon: 'linkedin',
            label: 'Saving LinkedIn post to Memex',
            renderAsOriginalImage: true,
        },
        success: {
            icon: CheckIcon,
            label: 'Saved LinkedIn post to Memex',
            iconColor: 'success',
        },
        error: {
            icon: CircleAlertIcon,
            label: 'Error saving LinkedIn post',
            iconColor: 'error',
        },
    },
    reddit: {
        saving: {
            icon: 'reddit',
            label: 'Saving Reddit post to Memex',
            renderAsOriginalImage: true,
        },
        success: {
            icon: CheckIcon,
            label: 'Saved Reddit post to Memex',
            iconColor: 'success',
        },
        error: {
            icon: CircleAlertIcon,
            label: 'Error saving Reddit post',
            iconColor: 'error',
        },
    },
    highlightTooltip: {
        enabled: {
            icon: CheckIcon,
            label: 'Highlight tooltip enabled',
            iconColor: 'success',
        },
        disabled: {
            icon: XIcon,
            label: 'Highlight tooltip disabled',
        },
    },
    lowCredits: {
        reminder: {
            icon: CircleAlertIcon,
            label: 'Running low on credits',
            iconColor: 'error',
        },
    },
}

function getNotificationCopy(
    notification: SaveNotificationState,
): NotificationCopy {
    const copy = copyByTypeAndStatus[notification.type][notification.status]

    if (copy && notification.type === 'lowCredits') {
        const { creditsLeft } = notification
        return {
            ...copy,
            label: `${creditsLeft} ${creditsLeft === 1 ? 'credit' : 'credits'} left. Add credits`,
        }
    }

    if (!copy) {
        return {
            icon: CircleAlertIcon,
            label: 'Notification unavailable',
            iconColor: 'error',
        }
    }

    return copy
}

export const SaveNotification: FC<SaveNotificationProps> = ({
    notification,
    onClose,
    onAddCredits,
    tagPicker,
    onAddTag,
    onTagSelected,
    onCloseTagPicker,
    onInteractionChange,
    tagShortcut,
}) => {
    const context = useUIContext()
    const { TagPicker } = context.uiCapabilities.inPageUi
    const overlayHost =
        context.shadowRoot?.host instanceof HTMLElement
            ? context.shadowRoot.host
            : null
    const { logic, state } = useLogic({
        LogicClass: SaveNotificationLogic,
        deps: {},
        inputs: {
            notification,
            pickerOpen: tagPicker != null,
            overlayHost,
            onInteractionChange,
        },
    })

    const dialogOverlay = useOverlay({
        kind: 'dialog',
        documentSurface: 'injected',
        isOpen: tagPicker != null,
        onClose: onCloseTagPicker,
        zIndex: SAVE_NOTIFICATION_TAG_PICKER_Z_INDEX,
    })
    if (!notification && !tagPicker) {
        return null
    }

    const copy = notification ? getNotificationCopy(notification) : undefined
    // The low-credits reminder is an action, not something to dismiss.
    const isLowCreditsReminder = notification?.type === 'lowCredits'
    const isTaggableNotification =
        notification != null &&
        'saveRequest' in notification &&
        notification.saveRequest != null &&
        (notification.status === 'saving' ||
            notification.status === 'success') &&
        notification.closing !== true
    const shouldShowDismissAffordance =
        !isLowCreditsReminder &&
        onClose != null &&
        state.showDismissAffordance === true

    return (
        <>
            {notification && copy && (
                <div
                    role="status"
                    className="pointer-events-none fixed inset-x-4 top-6 z-(--save-notification-z-index) flex justify-end"
                    style={
                        {
                            '--save-notification-z-index':
                                SAVE_NOTIFICATION_TAG_PICKER_Z_INDEX,
                        } as CSSProperties
                    }
                >
                    {isTaggableNotification ? (
                        <Card
                            onMouseEnter={logic.handleMouseEnter}
                            onMouseLeave={logic.handleMouseLeave}
                            onFocus={logic.handleFocus}
                            onBlur={logic.handleBlur}
                            className="pointer-events-auto w-full max-w-sm"
                        >
                            <CardHeader>
                                <CardTitle className="min-w-0">
                                    <span className="flex min-w-0 items-center gap-2">
                                        <SourceIcon
                                            icon={copy.icon}
                                            originalImage={
                                                copy.renderAsOriginalImage
                                            }
                                            size={16}
                                            className={cn(
                                                'size-4',
                                                copy.iconColor === 'success' &&
                                                    'text-success-foreground',
                                                copy.iconColor === 'error' &&
                                                    'text-destructive-foreground',
                                            )}
                                        />
                                        <span className="min-w-0 wrap-anywhere">
                                            {copy.label}
                                        </span>
                                    </span>
                                </CardTitle>
                                {onClose && (
                                    <CardAction>
                                        <LazyTooltip
                                            content="Dismiss notification"
                                            placement="top"
                                            offset={4}
                                            render={
                                                <Button
                                                    variant="ghost"
                                                    size="icon-xs"
                                                    aria-label="Dismiss notification"
                                                    onClick={onClose}
                                                />
                                            }
                                        >
                                            <XIcon
                                                size={16}
                                                className="shrink-0"
                                            />
                                        </LazyTooltip>
                                    </CardAction>
                                )}
                            </CardHeader>
                            {onAddTag && (
                                <CardPanel>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={onAddTag}
                                        >
                                            <TagIcon
                                                size={16}
                                                className="shrink-0"
                                            />
                                            Add Tag
                                        </Button>
                                        {tagShortcut && (
                                            <KeyDisplay keys={tagShortcut} />
                                        )}
                                    </div>
                                </CardPanel>
                            )}
                        </Card>
                    ) : (
                        <Button
                            variant="outline"
                            title={
                                isLowCreditsReminder
                                    ? 'Add credits'
                                    : 'Dismiss notification'
                            }
                            aria-label={
                                isLowCreditsReminder
                                    ? copy.label
                                    : `Dismiss notification: ${copy.label}`
                            }
                            onClick={
                                isLowCreditsReminder ? onAddCredits : onClose
                            }
                            onMouseEnter={logic.handleMouseEnter}
                            onMouseLeave={logic.handleMouseLeave}
                            onFocus={logic.handleFocus}
                            onBlur={logic.handleBlur}
                            className="pointer-events-auto max-w-full"
                        >
                            <SourceIcon
                                icon={
                                    shouldShowDismissAffordance
                                        ? XIcon
                                        : copy.icon
                                }
                                originalImage={
                                    shouldShowDismissAffordance
                                        ? false
                                        : copy.renderAsOriginalImage
                                }
                                size={16}
                            />
                            <span className="min-w-0">{copy.label}</span>
                        </Button>
                    )}
                </div>
            )}
            {tagPicker && (
                <OverlayDialog
                    binding={dialogOverlay}
                    modal={false}
                    aria-label="Add tags to saved content"
                >
                    <div
                        className={
                            'w-105 max-w-full h-160 max-h-full flex flex-col'
                        }
                    >
                        <div className={'flex-1 min-h-0'}>
                            <Suspense fallback={null}>
                                <TagPicker
                                    key={tagPicker.requestId}
                                    noPopout
                                    fullscreen
                                    fullscreenTitle="Add tags"
                                    fullscreenHeaderMode="rightClose"
                                    autoFocusSearch
                                    displayContext="searchFilters"
                                    hideFolders
                                    selectCreatedTags
                                    showListModeToggle
                                    searchPlaceholder="Search tags"
                                    selectedTagIds={tagPicker.selectedTagIds}
                                    onSelect={onTagSelected}
                                    onEscape={onCloseTagPicker}
                                />
                            </Suspense>
                        </div>
                        {(tagPicker.saving ||
                            tagPicker.pendingTagIds.length > 0) && (
                            <span
                                role="status"
                                aria-live="polite"
                                className={cn('py-2! px-4!', undefined)}
                            >
                                {tagPicker.saving
                                    ? 'Tags will be added when saving finishes.'
                                    : 'Updating tags…'}
                            </span>
                        )}
                    </div>
                </OverlayDialog>
            )}
        </>
    )
}
