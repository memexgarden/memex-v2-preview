import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Button } from '@/features/core/ui/coss/button'
import { Badge } from '@/features/core/ui/coss/badge'
import { Input } from '@/features/core/ui/coss/input'
import { Textarea } from '@/features/core/ui/coss/textarea'
import { Card } from '@/features/core/ui/coss/card'
import { Alert } from '@/features/core/ui/coss/alert'
import { Empty } from '@/features/core/ui/coss/empty'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    Dialog,
    DialogPopup,
    DialogHeader,
    DialogTitle,
    DialogPanel,
    DialogFooter,
} from '@/features/core/ui/coss/dialog'
import type { FC } from 'react'
import { focusOnMount } from '@/features/core/ui/focus-on-mount'
import { useLogic } from '@/features/core/logic/use-logic'
import type {
    SharedSearchLinkListItem,
    SharedSearchScopeDefinition,
} from '@app/common/features/sharing/types'
import { SearchShareModalLogic } from './search-share-modal-logic'
import {
    buildExistingLinkSummary,
    buildSearchShareSummary,
} from './search-share-summary'
import { CheckIcon, PenIcon, XIcon } from '@/features/icons'

export { buildSearchShareSummary } from './search-share-summary'
export type ShareCreationState = 'idle' | 'running' | 'success' | 'error'
export const SearchShareModal: FC<{
    isOpen: boolean
    onClose: () => void
    onCreateLink: () => void
    onCopyLink: () => void
    title: string
    description: string
    onTitleChange: (value: string) => void
    onDescriptionChange: (value: string) => void
    definition: SharedSearchScopeDefinition
    canCreateLink: boolean
    hasEquivalentPublicLink: boolean
    shareUrl?: string
    creationState: ShareCreationState
    errorMessage?: string | null
    existingLinks: SharedSearchLinkListItem[]
    existingLinksLoadState: 'running' | 'success' | 'error'
    existingLinksError?: string | null
    deletingSharedResourceId?: string | null
    buildExistingLinkUrl: (link: SharedSearchLinkListItem) => string
    onCopyExistingLink: (link: SharedSearchLinkListItem) => void
    onDeleteExistingLink: (link: SharedSearchLinkListItem) => void
    onUpdateExistingLink: (params: {
        link: SharedSearchLinkListItem
        title?: string
        description?: string
    }) => Promise<void> | void
}> = ({
    isOpen,
    onClose,
    onCreateLink,
    onCopyLink,
    title,
    description,
    onTitleChange,
    onDescriptionChange,
    definition,
    canCreateLink,
    hasEquivalentPublicLink,
    shareUrl,
    creationState,
    errorMessage,
    existingLinks,
    existingLinksLoadState,
    existingLinksError,
    deletingSharedResourceId,
    buildExistingLinkUrl,
    onCopyExistingLink,
    onDeleteExistingLink,
    onUpdateExistingLink,
}) => {
    const { logic, state } = useLogic({
        LogicClass: SearchShareModalLogic,
        deps: {},
        inputs: {
            onUpdateExistingLink,
        },
    })
    const {
        editingTitleLinkId,
        editingDescriptionLinkId,
        titleDraft,
        descriptionDraft,
        savingTitleLinkId,
        savingDescriptionLinkId,
    } = state
    const dialogOverlay0 = useOverlay({
        kind: 'dialog',
        isOpen,
        onClose: onClose,
    })
    if (!isOpen) {
        return null
    }
    const summaryRows = buildSearchShareSummary(definition)
    const hasLink = Boolean(shareUrl)
    const createButtonLabel = hasLink ? 'Link copied' : 'Create Link'
    const isCreateLinkDisabled =
        !canCreateLink || hasLink || hasEquivalentPublicLink
    return (
        <Dialog {...dialogOverlay0.rootProps} {...dialogOverlay0.modalProps}>
            <DialogPopup
                portalProps={dialogOverlay0.portalProps}
                {...dialogOverlay0.popupProps}
                {...dialogOverlay0.focusProps}
                aria-label={'Share search'}
                showCloseButton={false}
            >
                <DialogHeader>
                    <div className="flex items-center justify-between gap-2">
                        <DialogTitle>Share Search</DialogTitle>
                        <Button
                            aria-label="Close share search"
                            onClick={onClose}
                            variant="ghost"
                            size="icon-sm"
                        >
                            <XIcon className="shrink-0" />
                        </Button>
                    </div>
                </DialogHeader>
                <DialogPanel>
                    <div className="flex min-w-0 flex-col gap-4">
                        <Badge>Public link</Badge>
                        <span
                            className={cn(undefined, 'text-muted-foreground')}
                        >
                            Anyone with this link can open the shared search
                            scope.
                        </span>

                        <div
                            className={cn('flex flex-col gap-2', undefined)}
                            style={undefined}
                        >
                            <label htmlFor="shared-search-title">Title</label>
                            <Input
                                id="shared-search-title"
                                value={title}
                                placeholder="Optional title"
                                size="sm"
                                onChange={(event) =>
                                    onTitleChange(event.target.value)
                                }
                            />
                        </div>

                        <div
                            className={cn('flex flex-col gap-2', undefined)}
                            style={undefined}
                        >
                            <label htmlFor="shared-search-description">
                                Description
                            </label>
                            <Textarea
                                id={'shared-search-description'}
                                value={description}
                                placeholder={'Optional description'}
                                rows={4}
                                className={cn('min-h-24', undefined)}
                                onChange={(event) =>
                                    onDescriptionChange(event.target.value)
                                }
                            />
                        </div>

                        <Card
                            className={cn('min-w-0', undefined)}
                            style={undefined}
                        >
                            {summaryRows.map((row) => (
                                <div
                                    key={row.label}
                                    className={cn(
                                        'flex justify-between gap-4',
                                        undefined,
                                    )}
                                    style={undefined}
                                >
                                    <span
                                        className={cn(
                                            undefined,
                                            'text-muted-foreground',
                                        )}
                                    >
                                        {row.label}
                                    </span>
                                    <span>{row.value}</span>
                                </div>
                            ))}
                        </Card>

                        {hasLink ? (
                            <div
                                className={cn('w-full', undefined)}
                                style={undefined}
                            >
                                <Input
                                    aria-label="Shared search URL"
                                    value={shareUrl ?? ''}
                                    size="sm"
                                    disabled
                                    onChange={(event) => undefined}
                                />
                            </div>
                        ) : null}

                        {errorMessage ? (
                            <Alert variant={'error'} role={'status'}>
                                {errorMessage}
                            </Alert>
                        ) : null}

                        <Card
                            className={cn('min-w-0', undefined)}
                            style={undefined}
                        >
                            <div
                                className={cn(
                                    'flex flex-col gap-1 min-w-0',
                                    undefined,
                                )}
                                style={undefined}
                            >
                                <span>Create New Public Link</span>
                                {!canCreateLink ? (
                                    <span
                                        className={cn(
                                            undefined,
                                            'text-muted-foreground',
                                        )}
                                    >
                                        Set a query or filters first to create a
                                        public link.
                                    </span>
                                ) : hasEquivalentPublicLink ? (
                                    <span
                                        className={cn(
                                            undefined,
                                            'text-muted-foreground',
                                        )}
                                    >
                                        A public link already exists for this
                                        search scope.
                                    </span>
                                ) : null}
                            </div>
                            <Button
                                onClick={onCreateLink}
                                loading={creationState === 'running'}
                                disabled={isCreateLinkDisabled}
                                variant={'default'}
                            >
                                {createButtonLabel}
                            </Button>
                        </Card>

                        <div
                            className={cn(
                                'flex flex-col gap-3 pt-2',
                                undefined,
                            )}
                        >
                            <span>Your Public Links</span>
                            {existingLinksLoadState === 'running' ? (
                                <Empty>Loading links...</Empty>
                            ) : existingLinksError ? (
                                <Alert variant={'error'} role={'status'}>
                                    {existingLinksError}
                                </Alert>
                            ) : existingLinks.length === 0 ? (
                                <Empty>No public links created yet.</Empty>
                            ) : (
                                <Card style={undefined} className={'max-h-85'}>
                                    <ScrollArea className={'flex flex-col'}>
                                        <div className={'flex flex-col'}>
                                            {existingLinks.map((link) => (
                                                <div
                                                    key={link.sharedResourceId}
                                                    className={cn(
                                                        'flex flex-col items-stretch gap-2.5',
                                                        undefined,
                                                    )}
                                                    style={undefined}
                                                >
                                                    <div
                                                        className={cn(
                                                            'flex items-start justify-between gap-3',
                                                            undefined,
                                                        )}
                                                        style={undefined}
                                                    >
                                                        <div
                                                            className={cn(
                                                                'flex-1 min-w-0',
                                                                undefined,
                                                            )}
                                                            style={undefined}
                                                        >
                                                            <div
                                                                className={cn(
                                                                    'flex items-center gap-2',
                                                                    undefined,
                                                                )}
                                                                style={
                                                                    undefined
                                                                }
                                                            >
                                                                {editingTitleLinkId ===
                                                                link.sharedResourceId ? (
                                                                    <Input
                                                                        ref={
                                                                            focusOnMount
                                                                        }
                                                                        aria-label={
                                                                            'Shared link title'
                                                                        }
                                                                        value={
                                                                            titleDraft
                                                                        }
                                                                        onKeyDown={(
                                                                            event,
                                                                        ) =>
                                                                            logic.handleTitleKeyDown(
                                                                                event,
                                                                                link,
                                                                            )
                                                                        }
                                                                        placeholder={
                                                                            'Untitled link'
                                                                        }
                                                                        className={cn(
                                                                            'flex-1 min-w-0',
                                                                            undefined,
                                                                        )}
                                                                        onChange={(
                                                                            event,
                                                                        ) =>
                                                                            logic.setTitleDraft(
                                                                                event
                                                                                    .target
                                                                                    .value,
                                                                            )
                                                                        }
                                                                    />
                                                                ) : (
                                                                    <span
                                                                        data-placeholder={
                                                                            !link.title?.trim()
                                                                        }
                                                                    >
                                                                        {link.title?.trim() ||
                                                                            'Untitled link'}
                                                                    </span>
                                                                )}
                                                                <div
                                                                    className={cn(
                                                                        'inline-flex items-center gap-1 flex-none',
                                                                        undefined,
                                                                    )}
                                                                    style={
                                                                        undefined
                                                                    }
                                                                >
                                                                    {editingTitleLinkId ===
                                                                    link.sharedResourceId ? (
                                                                        <>
                                                                            <Button
                                                                                aria-label="Save title"
                                                                                onClick={() =>
                                                                                    void logic.saveTitle(
                                                                                        link,
                                                                                    )
                                                                                }
                                                                                disabled={
                                                                                    savingTitleLinkId ===
                                                                                    link.sharedResourceId
                                                                                }
                                                                                variant={
                                                                                    'ghost'
                                                                                }
                                                                                size={
                                                                                    'sm'
                                                                                }
                                                                            >
                                                                                {
                                                                                    <>
                                                                                        {savingTitleLinkId ===
                                                                                        link.sharedResourceId ? (
                                                                                            <Spinner />
                                                                                        ) : (
                                                                                            <CheckIcon
                                                                                                size="12px"
                                                                                                className="shrink-0"
                                                                                            />
                                                                                        )}
                                                                                    </>
                                                                                }
                                                                            </Button>
                                                                            <Button
                                                                                aria-label="Cancel title edit"
                                                                                onClick={() =>
                                                                                    logic.cancelEditingTitle()
                                                                                }
                                                                                disabled={
                                                                                    savingTitleLinkId ===
                                                                                    link.sharedResourceId
                                                                                }
                                                                                variant={
                                                                                    'ghost'
                                                                                }
                                                                                size={
                                                                                    'sm'
                                                                                }
                                                                            >
                                                                                {
                                                                                    <>
                                                                                        <XIcon
                                                                                            size="12px"
                                                                                            className="shrink-0"
                                                                                        />
                                                                                    </>
                                                                                }
                                                                            </Button>
                                                                        </>
                                                                    ) : (
                                                                        <Button
                                                                            aria-label="Edit title"
                                                                            onClick={() =>
                                                                                logic.startEditingTitle(
                                                                                    link,
                                                                                )
                                                                            }
                                                                            variant={
                                                                                'ghost'
                                                                            }
                                                                            size={
                                                                                'sm'
                                                                            }
                                                                        >
                                                                            {
                                                                                <>
                                                                                    <PenIcon
                                                                                        size="12px"
                                                                                        className="shrink-0"
                                                                                    />
                                                                                </>
                                                                            }
                                                                        </Button>
                                                                    )}
                                                                </div>
                                                            </div>
                                                            <div
                                                                className={cn(
                                                                    'flex items-center gap-2',
                                                                    undefined,
                                                                )}
                                                                style={
                                                                    undefined
                                                                }
                                                            >
                                                                {editingDescriptionLinkId ===
                                                                link.sharedResourceId ? (
                                                                    <Input
                                                                        ref={
                                                                            focusOnMount
                                                                        }
                                                                        aria-label={
                                                                            'Shared link description'
                                                                        }
                                                                        value={
                                                                            descriptionDraft
                                                                        }
                                                                        onKeyDown={(
                                                                            event,
                                                                        ) =>
                                                                            logic.handleDescriptionKeyDown(
                                                                                event,
                                                                                link,
                                                                            )
                                                                        }
                                                                        placeholder={
                                                                            'No description'
                                                                        }
                                                                        className={cn(
                                                                            'flex-1 min-w-0',
                                                                            undefined,
                                                                        )}
                                                                        onChange={(
                                                                            event,
                                                                        ) =>
                                                                            logic.setDescriptionDraft(
                                                                                event
                                                                                    .target
                                                                                    .value,
                                                                            )
                                                                        }
                                                                    />
                                                                ) : (
                                                                    <span
                                                                        data-placeholder={
                                                                            !link.description?.trim()
                                                                        }
                                                                        className={cn(
                                                                            undefined,
                                                                            'text-muted-foreground',
                                                                        )}
                                                                    >
                                                                        {link.description?.trim() ||
                                                                            'No description'}
                                                                    </span>
                                                                )}
                                                                <div
                                                                    className={cn(
                                                                        'inline-flex items-center gap-1 flex-none',
                                                                        undefined,
                                                                    )}
                                                                    style={
                                                                        undefined
                                                                    }
                                                                >
                                                                    {editingDescriptionLinkId ===
                                                                    link.sharedResourceId ? (
                                                                        <>
                                                                            <Button
                                                                                aria-label="Save description"
                                                                                onClick={() =>
                                                                                    void logic.saveDescription(
                                                                                        link,
                                                                                    )
                                                                                }
                                                                                disabled={
                                                                                    savingDescriptionLinkId ===
                                                                                    link.sharedResourceId
                                                                                }
                                                                                variant={
                                                                                    'ghost'
                                                                                }
                                                                                size={
                                                                                    'sm'
                                                                                }
                                                                            >
                                                                                {
                                                                                    <>
                                                                                        {savingDescriptionLinkId ===
                                                                                        link.sharedResourceId ? (
                                                                                            <Spinner />
                                                                                        ) : (
                                                                                            <CheckIcon
                                                                                                size="12px"
                                                                                                className="shrink-0"
                                                                                            />
                                                                                        )}
                                                                                    </>
                                                                                }
                                                                            </Button>
                                                                            <Button
                                                                                aria-label="Cancel description edit"
                                                                                onClick={() =>
                                                                                    logic.cancelEditingDescription()
                                                                                }
                                                                                disabled={
                                                                                    savingDescriptionLinkId ===
                                                                                    link.sharedResourceId
                                                                                }
                                                                                variant={
                                                                                    'ghost'
                                                                                }
                                                                                size={
                                                                                    'sm'
                                                                                }
                                                                            >
                                                                                {
                                                                                    <>
                                                                                        <XIcon
                                                                                            size="12px"
                                                                                            className="shrink-0"
                                                                                        />
                                                                                    </>
                                                                                }
                                                                            </Button>
                                                                        </>
                                                                    ) : (
                                                                        <Button
                                                                            aria-label="Edit description"
                                                                            onClick={() =>
                                                                                logic.startEditingDescription(
                                                                                    link,
                                                                                )
                                                                            }
                                                                            variant={
                                                                                'ghost'
                                                                            }
                                                                            size={
                                                                                'sm'
                                                                            }
                                                                        >
                                                                            {
                                                                                <>
                                                                                    <PenIcon
                                                                                        size="12px"
                                                                                        className="shrink-0"
                                                                                    />
                                                                                </>
                                                                            }
                                                                        </Button>
                                                                    )}
                                                                </div>
                                                            </div>
                                                            {buildExistingLinkSummary(
                                                                link.definition,
                                                            ) ? (
                                                                <span
                                                                    className={cn(
                                                                        undefined,
                                                                        'text-muted-foreground',
                                                                    )}
                                                                >
                                                                    {buildExistingLinkSummary(
                                                                        link.definition,
                                                                    )}
                                                                </span>
                                                            ) : null}
                                                        </div>
                                                        <span
                                                            className={cn(
                                                                undefined,
                                                                'text-muted-foreground',
                                                            )}
                                                        >
                                                            {new Date(
                                                                link.createdAt,
                                                            ).toLocaleString()}
                                                        </span>
                                                    </div>
                                                    <div
                                                        className={cn(
                                                            'flex items-center gap-2',
                                                            'max-sm:flex-wrap',
                                                            undefined,
                                                        )}
                                                        style={undefined}
                                                    >
                                                        <div
                                                            className={cn(
                                                                'flex-1 min-w-0',
                                                                undefined,
                                                            )}
                                                            style={undefined}
                                                        >
                                                            <Input
                                                                aria-label="Shared search URL"
                                                                value={buildExistingLinkUrl(
                                                                    link,
                                                                )}
                                                                size="sm"
                                                                disabled
                                                                onChange={(
                                                                    event,
                                                                ) => undefined}
                                                            />
                                                        </div>
                                                        <Button
                                                            onClick={() =>
                                                                onCopyExistingLink(
                                                                    link,
                                                                )
                                                            }
                                                            variant={'outline'}
                                                        >
                                                            {'Copy'}
                                                        </Button>
                                                        <Button
                                                            onClick={() =>
                                                                onDeleteExistingLink(
                                                                    link,
                                                                )
                                                            }
                                                            loading={
                                                                deletingSharedResourceId ===
                                                                link.sharedResourceId
                                                            }
                                                            variant={
                                                                'destructive'
                                                            }
                                                        >
                                                            {'Revoke'}
                                                        </Button>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </ScrollArea>
                                </Card>
                            )}
                        </div>
                    </div>
                </DialogPanel>
                <DialogFooter>
                    {hasLink ? (
                        <>
                            <Button onClick={onClose} variant={'outline'}>
                                {'Close'}
                            </Button>
                            <Button onClick={onCopyLink} variant={'default'}>
                                {'Copy Link'}
                            </Button>
                        </>
                    ) : (
                        <Button onClick={onClose} variant={'outline'}>
                            {'Close'}
                        </Button>
                    )}
                </DialogFooter>
            </DialogPopup>
        </Dialog>
    )
}
