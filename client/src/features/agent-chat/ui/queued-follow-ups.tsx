// Ported from T3 Code bb18f08c, apps/web/src/components/chat/QueuedRunsControl.tsx
// (QueuedRunsControl and QueuedMessage). Copyright (c) 2026 T3 Tools Inc., MIT;
// see ./t3code.LICENSE. Memex queues follow-ups in the client, so T3's server
// run states, attribution and attachments are left out; the reorder handle is
// Memex's own.
import type { DragEvent } from 'react'
import { Button } from '@/features/core/ui/coss/button'
import { Kbd, KbdGroup } from '@/features/core/ui/coss/kbd'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    ArrowUpIcon,
    ChevronDownIcon,
    GripVerticalIcon,
    PencilIcon,
    XIcon,
} from '@/features/icons'
import type { QueuedFollowUpMessage } from './ai-chat-logic'

// A longer queue shows its first messages and a button that shows the rest.
const QUEUE_VISIBLE_ROWS = 3

// T3's default chords, formatted as its formatShortcutKeyParts does: the
// steer shortcut it shows is Ctrl+Enter, the edit shortcut Alt+ArrowUp.
const IS_MAC =
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad|iPod/.test(navigator.platform)
const STEER_SHORTCUT_KEYS = IS_MAC ? ['⌃', '↵'] : ['Ctrl', '↵']
const STEER_SHORTCUT_LABEL = IS_MAC ? '⌃Enter' : 'Ctrl+Enter'
const EDIT_SHORTCUT_LABEL = IS_MAC ? '⌥↑' : 'Alt+↑'

export interface QueuedFollowUpsProps {
    messages: QueuedFollowUpMessage[]
    /** A reply streams and can take a queued message now. */
    canSteer: boolean
    steeringMessageId: string | null
    editingMessageId: string | null
    showAll: boolean
    /** Side padding of the timeline rows, so the queue lines up with them. */
    className?: string
    onToggleShowAll: () => void
    onSteer: (messageId: string) => void
    onEdit: (messageId: string) => void
    onCancelEdit: () => void
    onRemove: (messageId: string) => void
    onDrop: (event: DragEvent, targetId: string) => void
}

export function QueuedFollowUps(props: QueuedFollowUpsProps) {
    const items = props.messages
    if (items.length === 0) return null
    const busy = props.steeringMessageId != null
    const collapsible = items.length > QUEUE_VISIBLE_ROWS
    const visibleItems =
        collapsible && !props.showAll
            ? items.slice(0, QUEUE_VISIBLE_ROWS - 1)
            : items

    return (
        <section
            aria-label={'Queued follow-up messages'}
            data-thread-queue="true"
            // Anchors the sr-only live region inside the timeline scroller.
            className={cn(
                'relative mx-auto flex w-full min-w-0 max-w-184 flex-col gap-2 px-3 pb-4 sm:px-6',
                props.className,
            )}
        >
            <span className="sr-only" aria-live="polite">
                {`${items.length} queued`}
            </span>
            <ol className="flex flex-col items-end gap-3">
                {visibleItems.map((message, position) => {
                    const isEditing = message.id === props.editingMessageId
                    return (
                        // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Drop target for reordering; the draggable Button inside is the interactive control.
                        <li
                            key={message.id}
                            aria-label={`Queued message ${position + 1} of ${items.length}, not sent`}
                            aria-posinset={position + 1}
                            aria-setsize={items.length}
                            aria-current={isEditing ? 'true' : undefined}
                            className="group/queued flex w-full flex-col items-end gap-1"
                            onDragOver={(event) => event.preventDefault()}
                            onDrop={(event) => props.onDrop(event, message.id)}
                        >
                            {/* Dashed and unfilled: a turn that has not been sent yet. */}
                            <div
                                className={cn(
                                    'flex min-w-0 max-w-4/5 flex-col rounded-2xl border border-dashed px-3 py-2 text-sm',
                                    isEditing
                                        ? 'border-primary/60 text-foreground'
                                        : 'border-muted-foreground/40 text-muted-foreground',
                                )}
                            >
                                {/* In full, like a sent turn: a queued message is read before it is sent. */}
                                <p className="whitespace-pre-wrap wrap-anywhere">
                                    {message.prompt}
                                </p>
                            </div>
                            <div className="flex items-center gap-0.5 pe-1 text-muted-foreground text-xs">
                                {props.canSteer && !isEditing ? (
                                    <LazyTooltip
                                        render={
                                            <span className="flex shrink-0" />
                                        }
                                        content={
                                            position === 0
                                                ? `Send into the current turn (${STEER_SHORTCUT_LABEL})`
                                                : 'Send into the current turn'
                                        }
                                    >
                                        <Button
                                            size="xs"
                                            variant="ghost"
                                            disabled={busy}
                                            onClick={() =>
                                                props.onSteer(message.id)
                                            }
                                        >
                                            <ArrowUpIcon />
                                            Send now
                                            {position === 0 ? (
                                                <span
                                                    aria-hidden
                                                    className="inline-flex pointer-coarse:hidden"
                                                >
                                                    <KbdGroup>
                                                        {STEER_SHORTCUT_KEYS.map(
                                                            (key) => (
                                                                <Kbd key={key}>
                                                                    {key}
                                                                </Kbd>
                                                            ),
                                                        )}
                                                    </KbdGroup>
                                                </span>
                                            ) : null}
                                        </Button>
                                    </LazyTooltip>
                                ) : null}
                                {isEditing ? (
                                    <>
                                        <span className="px-1 text-foreground">
                                            Editing in the composer
                                        </span>
                                        <Button
                                            size="xs"
                                            variant="ghost"
                                            aria-label={
                                                'Cancel editing queued message'
                                            }
                                            onClick={props.onCancelEdit}
                                        >
                                            Cancel
                                        </Button>
                                    </>
                                ) : (
                                    <>
                                        {/* The span keeps the tooltip on a disabled button. */}
                                        <LazyTooltip
                                            render={
                                                <span className="flex shrink-0" />
                                            }
                                            content={
                                                position === items.length - 1
                                                    ? `Edit in the composer (${EDIT_SHORTCUT_LABEL})`
                                                    : 'Edit in the composer'
                                            }
                                        >
                                            <Button
                                                size="icon-xs"
                                                variant="ghost"
                                                aria-label={
                                                    'Edit queued message'
                                                }
                                                disabled={busy}
                                                onClick={() =>
                                                    props.onEdit(message.id)
                                                }
                                            >
                                                <PencilIcon />
                                            </Button>
                                        </LazyTooltip>
                                        <LazyTooltip
                                            render={
                                                <span className="flex shrink-0" />
                                            }
                                            content={'Drag to reorder'}
                                        >
                                            <Button
                                                size="icon-xs"
                                                variant="ghost"
                                                aria-label={
                                                    'Reorder queued message'
                                                }
                                                disabled={busy}
                                                draggable
                                                className="cursor-grab active:cursor-grabbing"
                                                onDragStart={(event) => {
                                                    event.dataTransfer.effectAllowed =
                                                        'move'
                                                    event.dataTransfer.setData(
                                                        'text/plain',
                                                        message.id,
                                                    )
                                                }}
                                            >
                                                <GripVerticalIcon />
                                            </Button>
                                        </LazyTooltip>
                                        <LazyTooltip
                                            content={'Remove from queue'}
                                            render={
                                                <Button
                                                    size="icon-xs"
                                                    variant="ghost"
                                                    aria-label={
                                                        'Remove queued message'
                                                    }
                                                    disabled={busy}
                                                    onClick={() =>
                                                        props.onRemove(
                                                            message.id,
                                                        )
                                                    }
                                                />
                                            }
                                        >
                                            <XIcon />
                                        </LazyTooltip>
                                    </>
                                )}
                            </div>
                        </li>
                    )
                })}
            </ol>
            {collapsible ? (
                <div className="self-end pe-1">
                    <Button
                        size="xs"
                        variant="link"
                        aria-expanded={props.showAll}
                        // Keep the composer focused; keyboard activation still works.
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={props.onToggleShowAll}
                    >
                        {props.showAll
                            ? 'Show fewer'
                            : `Show all ${items.length} queued`}
                        <ChevronDownIcon
                            aria-hidden
                            className={cn(
                                'size-3.5 transition-transform duration-150 motion-reduce:transition-none',
                                props.showAll && 'rotate-180',
                            )}
                        />
                    </Button>
                </div>
            ) : null}
        </section>
    )
}
