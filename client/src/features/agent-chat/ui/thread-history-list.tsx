// Ported from T3 Code, apps/web/src/components/ui/collapsible-section-header.tsx
// (CollapsibleSectionHeader, without its rule and count) and apps/web/src/components/sidebar/SidebarThreadRow.tsx
// (the "card" row). Copyright (c) 2026 T3 Tools Inc., MIT; see ./t3code.LICENSE.
// The project line shows the chat's first referenced page, the device line its
// date. T3's status slot, pinning, snoozing, drag and hover card are left out;
// the actions button is Memex's own.
import { useVirtualizer } from '@tanstack/react-virtual'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Spinner } from '@/features/core/ui/coss/spinner'
import {
    ChevronDownIcon,
    ClockIcon,
    EllipsisIcon,
    GlobeIcon,
    LibraryIcon,
} from '@/features/icons'
import { formatDate } from '@/utils/format-date'
import type { ChatThreadHistoryItem } from '@app/common/features/ai-chat/storage/types'
import type {
    ThreadHistoryListItem,
    ThreadHistoryLogic,
    ThreadHistoryState,
} from './thread-history-logic'

const ITEM_SIZE_ESTIMATES: Record<ThreadHistoryListItem['kind'], number> = {
    header: 36,
    thread: 82,
    empty: 32,
    loading: 32,
}
const OVERSCAN = 6

export interface ThreadHistoryVirtualListProps {
    history: ThreadHistoryLogic
    /** List rows the caller derives from the subscribed history state. */
    items: ThreadHistoryListItem[]
    scrollElement: ThreadHistoryState['scrollElement']
    scrollMargin: number
    activeThreadId?: string
    loadingThreadId?: string
    deletingThreadId?: string
    menuThreadId?: string
    touchMode: boolean
    onSelectThread: (threadId: string) => void
    onOpenThreadMenu: (threadId: string, target: HTMLElement) => void
}

/** Finds the scroll viewport first; the virtualizer needs it. */
export function ThreadHistoryVirtualList(props: ThreadHistoryVirtualListProps) {
    const { setListElement } = props.history
    return (
        <div ref={setListElement} className="relative w-full">
            {props.scrollElement == null ? null : (
                <ThreadHistoryVirtualItems
                    {...props}
                    scrollElement={props.scrollElement}
                />
            )}
        </div>
    )
}

// Owns the virtualizer, which React Compiler does not compile ("incompatible
// library"). Rows render in the compiled ThreadHistoryItem.
function ThreadHistoryVirtualItems(
    props: ThreadHistoryVirtualListProps & { scrollElement: Element },
) {
    const { items, scrollElement, scrollMargin, history } = props
    // oxlint-disable-next-line react/incompatible-library -- @tanstack/react-virtual's useVirtualizer is isolated in this thin wrapper; rows render in compiled ThreadHistoryItem.
    const virtualizer = useVirtualizer<Element, HTMLDivElement>({
        count: items.length,
        getScrollElement: () => scrollElement,
        getItemKey: (index) => items[index]?.key ?? index,
        estimateSize: (index) =>
            ITEM_SIZE_ESTIMATES[items[index]?.kind ?? 'thread'],
        overscan: OVERSCAN,
        scrollMargin,
        onChange: (instance) =>
            history.handleRenderedRangeEnd(instance.range?.endIndex ?? -1),
    })
    const { measureElement } = virtualizer
    return (
        <div
            className="relative w-full"
            style={{ height: virtualizer.getTotalSize() }}
        >
            {virtualizer.getVirtualItems().map((virtualItem) => {
                const item = items[virtualItem.index]
                if (item == null) return null
                return (
                    <div
                        key={virtualItem.key}
                        ref={measureElement}
                        data-index={virtualItem.index}
                        className="absolute inset-x-0 top-0"
                        style={{
                            transform: `translateY(${
                                virtualItem.start - scrollMargin
                            }px)`,
                        }}
                    >
                        <ThreadHistoryItem {...props} item={item} />
                    </div>
                )
            })}
        </div>
    )
}

function ThreadHistoryItem(
    props: ThreadHistoryVirtualListProps & { item: ThreadHistoryListItem },
) {
    const { item } = props
    switch (item.kind) {
        case 'header':
            return (
                <ThreadHistorySectionHeader
                    label={item.label}
                    expanded={item.expanded}
                    onToggle={() => props.history.toggleSection(item.section)}
                />
            )
        case 'empty':
            return (
                <p className="px-2 py-1.5 text-muted-foreground text-sm">
                    {item.message}
                </p>
            )
        case 'loading':
            return (
                <div className="flex justify-center py-1.5 text-muted-foreground">
                    <Spinner className="size-5" />
                </div>
            )
        case 'thread':
            return (
                <ThreadHistoryRow
                    thread={item.thread}
                    isActive={props.activeThreadId === item.thread.id}
                    isBusy={
                        props.loadingThreadId === item.thread.id ||
                        props.deletingThreadId === item.thread.id
                    }
                    menuOpen={props.menuThreadId === item.thread.id}
                    touchMode={props.touchMode}
                    onSelect={() => props.onSelectThread(item.thread.id)}
                    onOpenMenu={(target) =>
                        props.onOpenThreadMenu(item.thread.id, target)
                    }
                />
            )
    }
}

function ThreadHistorySectionHeader(props: {
    label: string
    expanded: boolean
    onToggle: () => void
}) {
    return (
        <button
            type="button"
            aria-expanded={props.expanded}
            onClick={props.onToggle}
            className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left font-medium text-muted-foreground text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
            <span className="min-w-0 flex-1 truncate">{props.label}</span>
            <ChevronDownIcon
                aria-hidden
                className={cn(
                    'size-3.5 shrink-0 transition-transform',
                    !props.expanded && '-rotate-90',
                )}
            />
        </button>
    )
}

function ThreadHistoryRow(props: {
    thread: ChatThreadHistoryItem
    isActive: boolean
    isBusy: boolean
    menuOpen: boolean
    touchMode: boolean
    onSelect: () => void
    onOpenMenu: (target: HTMLElement) => void
}) {
    const title = props.thread.title || 'Untitled chat'
    const pageTitle = props.thread.firstReferenceTitle
    const EyebrowIcon = pageTitle != null ? GlobeIcon : LibraryIcon
    return (
        <div className="group/thread-row relative py-0.5">
            <button
                type="button"
                disabled={props.isBusy}
                aria-current={props.isActive ? 'page' : undefined}
                className={cn(
                    'relative w-full cursor-pointer overflow-hidden rounded-md px-2.5 py-2 text-left outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-64',
                    props.isActive
                        ? 'bg-accent text-foreground'
                        : 'text-foreground hover:bg-accent',
                )}
                onClick={props.onSelect}
            >
                {/* The end padding keeps the actions button off the text. */}
                <span className="flex h-5 min-w-0 items-center gap-1.5 pe-6 text-muted-foreground text-xs">
                    <EyebrowIcon aria-hidden className="size-3.5 shrink-0" />
                    <span className="min-w-0 truncate">
                        {pageTitle ?? 'Library'}
                    </span>
                </span>
                <span className="mt-1 flex h-5 min-w-0 items-center gap-1.5">
                    <span className="min-w-0 truncate text-start font-medium text-sm">
                        {title}
                    </span>
                </span>
                <span className="mt-0.5 flex min-h-4 min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
                    <ClockIcon aria-hidden className="size-3 shrink-0" />
                    <span className="min-w-0 truncate">
                        {formatDate(props.thread.created_at)}
                    </span>
                </span>
            </button>
            <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Actions for ${title}`}
                disabled={props.isBusy}
                className={cn(
                    'absolute end-1.5 top-2',
                    !props.touchMode &&
                        !props.menuOpen &&
                        'opacity-0 group-hover/thread-row:opacity-100 group-focus-within/thread-row:opacity-100',
                )}
                onClick={(event) => props.onOpenMenu(event.currentTarget)}
            >
                <EllipsisIcon />
            </Button>
        </div>
    )
}
