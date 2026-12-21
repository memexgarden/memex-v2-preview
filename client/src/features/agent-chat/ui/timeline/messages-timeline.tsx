import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { LegendList } from '@legendapp/list/react'
import { Button } from '@/features/core/ui/coss/button'
import { Input } from '@/features/core/ui/coss/input'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { useLogic } from '@/features/core/logic/use-logic'
import { useUIContext } from '@/ui-scripts/context-provider'
import { MOBILE_GLASS_TOP_ICON_CLASS } from '@/features/core/ui/mobile-glass'
import { GlassButton } from '@/features/core/ui/project-registry/overlay-button/glass'
import { TimelineLogic, type TimelineRow } from './timeline-logic'
import {
    ChevronDownIcon,
    ChevronUpIcon,
    QuoteIcon,
    SearchIcon,
    XIcon,
} from '@/features/icons'

export function MessagesTimeline(props: {
    threadLoadState: TaskState
    /** Renders the Find button there, as a floating top bar button. */
    findButtonHost?: HTMLElement | null
    rows: TimelineRow[]
    renderRow: (row: TimelineRow, index: number, findQuery: string) => ReactNode
    targetMessageId?: number
    disableAutoScroll?: boolean
    canQuote: boolean
    onQuote: (messageId: number, text: string) => Promise<void>
    onScrolledChange?: (scrolled: boolean) => void
    /**
     * Padding that clears a top bar floating over the list. The rows start
     * below it and scroll under it.
     */
    topInsetClassName?: string
    /**
     * Height of a composer floating over the end of the list. The list ends
     * with that much space, as in T3 Code, so the last row scrolls above it.
     */
    bottomInset?: number
    /**
     * Rows after the messages that scroll with them, such as the queued
     * follow-ups, as T3 Code's timeline footer.
     */
    footer?: ReactNode
}) {
    const context = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: TimelineLogic,
        deps: { bgModules: context.bgModules },
        inputs: props,
    })
    // Destructured so the compiler does not type the object as a ref.
    const { setViewport, setFindInput, setList, setHeader } = logic
    return (
        // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Viewport container captures bubbled keyboard, scroll, and text-selection events from the focusable LegendList and search input inside.
        <div
            ref={setViewport}
            className="relative flex min-h-0 min-w-0 flex-1 flex-col"
            onKeyDown={logic.onKeyDown}
            onWheel={logic.onWheel}
            onTouchMove={logic.onTouchMove}
            onPointerDown={logic.onPointerDown}
            onPointerUp={logic.captureSelection}
            onKeyUp={logic.captureSelection}
        >
            {state.findOpen ? (
                <div className={props.topInsetClassName}>
                    <div
                        role="search"
                        aria-label="Find in thread"
                        className="flex items-center gap-1 border-b px-2 py-1.5"
                    >
                        <Input
                            ref={setFindInput}
                            value={state.findQuery}
                            onChange={(event) =>
                                logic.setFindQuery(event.target.value)
                            }
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                    event.preventDefault()
                                    logic.moveFind(event.shiftKey ? -1 : 1)
                                }
                            }}
                            placeholder="Find in thread"
                            aria-label="Find in thread"
                            className="min-w-0 flex-1"
                        />
                        <span
                            className="shrink-0 text-xs tabular-nums text-muted-foreground"
                            aria-live="polite"
                        >
                            {state.matchingRows.length
                                ? state.activeMatch + 1
                                : 0}
                            /{state.matchingRows.length}
                        </span>
                        <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label="Previous match"
                            onClick={() => logic.moveFind(-1)}
                            disabled={!state.matchingRows.length}
                        >
                            <ChevronUpIcon />
                        </Button>
                        <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label="Next match"
                            onClick={() => logic.moveFind(1)}
                            disabled={!state.matchingRows.length}
                        >
                            <ChevronDownIcon />
                        </Button>
                        <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label="Close find"
                            onClick={logic.closeFind}
                        >
                            <XIcon />
                        </Button>
                    </div>
                </div>
            ) : props.findButtonHost != null ? (
                createPortal(
                    <GlassButton
                        size="top-bar"
                        aria-label="Find in thread"
                        onClick={() => logic.setFindOpen(true)}
                    >
                        <SearchIcon className={MOBILE_GLASS_TOP_ICON_CLASS} />
                    </GlassButton>,
                    props.findButtonHost,
                )
            ) : (
                <div
                    className={cn(
                        'absolute right-2 top-0 z-10 opacity-0 focus-within:opacity-100 hover:opacity-100 pointer-coarse:opacity-100',
                        props.topInsetClassName,
                    )}
                >
                    <GlassButton
                        size="icon-xs"
                        aria-label="Find in thread"
                        onClick={() => logic.setFindOpen(true)}
                    >
                        <SearchIcon />
                    </GlassButton>
                </div>
            )}
            <LegendList<TimelineRow>
                ref={setList}
                data={props.rows}
                extraData={{
                    findQuery: state.findQuery,
                    renderRow: props.renderRow,
                }}
                keyExtractor={(row) => String(row.id)}
                getItemType={(row) => row.role}
                renderItem={({ item, index }) =>
                    props.renderRow(item, index, state.findQuery)
                }
                estimatedItemSize={120}
                initialScrollIndex={state.openingIndex}
                anchoredEndSpace={
                    state.openingIndex != null
                        ? { anchorIndex: state.openingIndex }
                        : undefined
                }
                maintainScrollAtEnd={
                    !props.disableAutoScroll &&
                    !state.findOpen &&
                    state.following
                }
                maintainScrollAtEndThreshold={0.15}
                maintainVisibleContentPosition
                onLoad={() => void logic.onLoad()}
                onScroll={logic.onScroll}
                className="h-full min-h-0 flex-1 overflow-x-hidden overscroll-y-contain"
                contentContainerStyle={{ paddingBottom: 16 }}
                ListHeaderComponent={
                    props.topInsetClassName != null && !state.findOpen ? (
                        <div
                            aria-hidden="true"
                            className={props.topInsetClassName}
                            ref={setHeader}
                        />
                    ) : undefined
                }
                ListFooterComponent={
                    props.footer || props.bottomInset ? (
                        <>
                            {props.footer}
                            {props.bottomInset ? (
                                <div
                                    aria-hidden="true"
                                    style={{ height: props.bottomInset }}
                                />
                            ) : null}
                        </>
                    ) : undefined
                }
                tabIndex={0}
                aria-label="Chat messages"
            />
            {!state.atEnd && !state.findOpen ? (
                <div
                    className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center"
                    style={
                        props.bottomInset
                            ? { bottom: props.bottomInset + 8 }
                            : undefined
                    }
                >
                    <GlassButton
                        size="xs"
                        className="pointer-events-auto"
                        onClick={() => void logic.jumpToLatest()}
                    >
                        <ChevronDownIcon />
                        Scroll to end
                    </GlassButton>
                </div>
            ) : null}
            <Popover
                open={state.quote != null}
                onOpenChange={(open) => {
                    if (!open) logic.clearQuote()
                }}
                modal={false}
            >
                {state.quote ? (
                    <PopoverPopup
                        anchor={{
                            getBoundingClientRect: () => state.quote!.rect,
                        }}
                        side="top"
                        initialFocus={false}
                        finalFocus={false}
                        portalProps={{
                            container: context.shadowRoot ?? undefined,
                        }}
                    >
                        <Button
                            variant="ghost"
                            size="sm"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => void logic.citeSelection()}
                            loading={state.quotePending}
                        >
                            <QuoteIcon />
                            Quote in reply
                        </Button>
                    </PopoverPopup>
                ) : null}
            </Popover>
            {state.error ? (
                <p
                    role="alert"
                    className="px-2 py-1 text-sm text-destructive-foreground"
                >
                    {state.error}
                </p>
            ) : null}
        </div>
    )
}
