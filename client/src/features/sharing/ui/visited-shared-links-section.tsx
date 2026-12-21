import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { Empty } from '@/features/core/ui/coss/empty'
import { Button } from '@/features/core/ui/coss/button'
import { Input } from '@/features/core/ui/coss/input'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Card } from '@/features/core/ui/coss/card'
import { focusOnMount } from '@/features/core/ui/focus-on-mount'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { type FC, type KeyboardEvent } from 'react'
import { SourceIcon } from '@/features/icons/source-icon'
import type { VisitedSharedLinkListItem } from '@app/common/features/sharing/types'
import {
    buildVisitedSharedLinkSummary,
    getVisitedSharedLinkDescription,
    getVisitedSharedLinkIcon,
    resolveVisitedSharedLinkTitle,
} from './visited-shared-links-helpers'
import { CheckIcon, PenIcon, XIcon } from '@/features/icons'

export type VisitedSharedLinksSectionProps = {
    title?: string
    links: VisitedSharedLinkListItem[]
    loadState: 'running' | 'success' | 'error'
    errorMessage?: string | null
    activeSharedResourceId?: string | null
    pendingSharedResourceId?: string | null
    deletingSharedResourceId?: string | null
    editingSharedResourceId?: string | null
    savingSharedResourceId?: string | null
    aliasDraft?: string
    className?: string
    onAliasDraftChange?: (value: string) => void
    onOpenLink?: (link: VisitedSharedLinkListItem) => void
    onStartEditingAlias?: (link: VisitedSharedLinkListItem) => void
    onCancelEditingAlias?: () => void
    onSaveAlias?: (link: VisitedSharedLinkListItem) => void
    onAliasKeyDown?: (
        event: KeyboardEvent<HTMLInputElement>,
        link: VisitedSharedLinkListItem,
    ) => void
    onDeleteLink?: (link: VisitedSharedLinkListItem) => void
}
export const VisitedSharedLinksSection: FC<VisitedSharedLinksSectionProps> = (
    props,
) => {
    const showActions =
        props.onStartEditingAlias != null &&
        props.onCancelEditingAlias != null &&
        props.onSaveAlias != null &&
        props.onDeleteLink != null &&
        props.onAliasDraftChange != null
    return (
        <div
            className={cn('flex flex-col gap-3', props.className)}
            style={undefined}
        >
            {props.title ? <span>{props.title}</span> : null}
            {props.loadState === 'running' ? (
                <Empty>Loading shared links...</Empty>
            ) : props.errorMessage ? (
                <Empty>{props.errorMessage}</Empty>
            ) : props.links.length === 0 ? (
                <Empty>No shared links viewed yet.</Empty>
            ) : (
                <div className={'flex max-h-80 flex-col'}>
                    <ScrollArea className={'flex flex-col'}>
                        <div className={'flex flex-col gap-2 pr-1'}>
                            {props.links.map((link) => {
                                const description =
                                    getVisitedSharedLinkDescription(link)
                                const filtersSummary =
                                    buildVisitedSharedLinkSummary(link)
                                const isActiveSharedLink =
                                    props.activeSharedResourceId ===
                                    link.sharedResourceId
                                const isPendingSharedLink =
                                    props.pendingSharedResourceId ===
                                    link.sharedResourceId
                                const isDeletingSharedLink =
                                    props.deletingSharedResourceId ===
                                    link.sharedResourceId
                                const isEditingAlias =
                                    props.editingSharedResourceId ===
                                    link.sharedResourceId
                                const isSavingAlias =
                                    props.savingSharedResourceId ===
                                    link.sharedResourceId
                                return (
                                    <Card
                                        key={link.sharedResourceId}
                                        className={cn(
                                            'w-full min-w-0 relative',
                                            "[&_>_[data-slot='text']]:relative [&_>_[data-slot='text']]:z-1 [&_>_[data-slot='text']]:pointer-events-none",
                                            undefined,
                                        )}
                                        style={undefined}
                                    >
                                        <Button
                                            aria-label={resolveVisitedSharedLinkTitle(
                                                link,
                                            )}
                                            aria-pressed={isActiveSharedLink}
                                            disabled={
                                                isPendingSharedLink ||
                                                isDeletingSharedLink ||
                                                isEditingAlias
                                            }
                                            onClick={() =>
                                                props.onOpenLink?.(link)
                                            }
                                            className={cn(
                                                'absolute z-0 inset-0 w-full h-full',
                                                undefined,
                                            )}
                                            style={undefined}
                                        />
                                        <div
                                            className={cn(
                                                'relative z-1 pointer-events-none flex items-center justify-between gap-2',
                                                undefined,
                                            )}
                                            style={undefined}
                                        >
                                            <div
                                                className={cn(
                                                    'inline-flex items-center justify-center flex-none text-muted-foreground',
                                                    undefined,
                                                )}
                                            >
                                                <SourceIcon
                                                    icon={getVisitedSharedLinkIcon(
                                                        link,
                                                    )}
                                                    size="12px"
                                                />
                                            </div>
                                            {isEditingAlias && showActions ? (
                                                <Input
                                                    ref={focusOnMount}
                                                    aria-label={
                                                        'Visited link alias'
                                                    }
                                                    value={
                                                        props.aliasDraft ?? ''
                                                    }
                                                    onClick={(event) =>
                                                        event.stopPropagation()
                                                    }
                                                    onKeyDown={(event) =>
                                                        props.onAliasKeyDown?.(
                                                            event,
                                                            link,
                                                        )
                                                    }
                                                    className={cn(
                                                        'pointer-events-auto flex-1 min-w-0',
                                                        undefined,
                                                    )}
                                                    onChange={(event) =>
                                                        props.onAliasDraftChange?.(
                                                            event.target.value,
                                                        )
                                                    }
                                                />
                                            ) : (
                                                <span>
                                                    {resolveVisitedSharedLinkTitle(
                                                        link,
                                                    )}
                                                </span>
                                            )}
                                            {isPendingSharedLink ? (
                                                <div
                                                    className={cn(
                                                        'inline-flex items-center justify-center min-w-3.5 min-h-3.5',
                                                        undefined,
                                                    )}
                                                    style={undefined}
                                                >
                                                    <Spinner />
                                                </div>
                                            ) : showActions ? (
                                                <div
                                                    className={cn(
                                                        'relative pointer-events-auto inline-flex items-center gap-1 flex-none',
                                                        undefined,
                                                    )}
                                                    style={undefined}
                                                >
                                                    {isEditingAlias ? (
                                                        <>
                                                            <Button
                                                                disabled={
                                                                    isSavingAlias
                                                                }
                                                                onClick={(
                                                                    event,
                                                                ) => {
                                                                    event.preventDefault()
                                                                    event.stopPropagation()
                                                                    props.onSaveAlias?.(
                                                                        link,
                                                                    )
                                                                }}
                                                                aria-label="Save alias"
                                                                title="Save alias"
                                                                variant={
                                                                    'ghost'
                                                                }
                                                                size={'sm'}
                                                            >
                                                                {
                                                                    <>
                                                                        {isSavingAlias ? (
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
                                                                disabled={
                                                                    isSavingAlias
                                                                }
                                                                onClick={(
                                                                    event,
                                                                ) => {
                                                                    event.preventDefault()
                                                                    event.stopPropagation()
                                                                    props.onCancelEditingAlias?.()
                                                                }}
                                                                aria-label="Cancel alias edit"
                                                                title="Cancel"
                                                                variant={
                                                                    'ghost'
                                                                }
                                                                size={'sm'}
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
                                                        <>
                                                            <Button
                                                                disabled={
                                                                    isDeletingSharedLink
                                                                }
                                                                onClick={(
                                                                    event,
                                                                ) => {
                                                                    event.preventDefault()
                                                                    event.stopPropagation()
                                                                    props.onStartEditingAlias?.(
                                                                        link,
                                                                    )
                                                                }}
                                                                aria-label="Edit visited shared link alias"
                                                                title="Set alias"
                                                                variant={
                                                                    'ghost'
                                                                }
                                                                size={'sm'}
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
                                                            <Button
                                                                disabled={
                                                                    isDeletingSharedLink
                                                                }
                                                                onClick={(
                                                                    event,
                                                                ) => {
                                                                    event.preventDefault()
                                                                    event.stopPropagation()
                                                                    props.onDeleteLink?.(
                                                                        link,
                                                                    )
                                                                }}
                                                                aria-label="Remove visited shared link"
                                                                title="Remove from visited links"
                                                                variant={
                                                                    'ghost'
                                                                }
                                                                size={'sm'}
                                                            >
                                                                {
                                                                    <>
                                                                        {isDeletingSharedLink ? (
                                                                            <Spinner />
                                                                        ) : (
                                                                            <XIcon
                                                                                size="12px"
                                                                                className="shrink-0"
                                                                            />
                                                                        )}
                                                                    </>
                                                                }
                                                            </Button>
                                                        </>
                                                    )}
                                                </div>
                                            ) : null}
                                        </div>
                                        {description ? (
                                            <span
                                                className={cn(
                                                    undefined,
                                                    'text-muted-foreground',
                                                )}
                                            >
                                                {description}
                                            </span>
                                        ) : null}
                                        {filtersSummary ? (
                                            <span
                                                className={cn(
                                                    undefined,
                                                    'text-muted-foreground',
                                                )}
                                            >
                                                {filtersSummary}
                                            </span>
                                        ) : null}
                                    </Card>
                                )
                            })}
                        </div>
                    </ScrollArea>
                </div>
            )}
        </div>
    )
}
