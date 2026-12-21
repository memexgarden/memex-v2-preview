import { Effect } from 'effect'
import type {
    LegendListRef,
    NativeScrollEvent,
    NativeSyntheticEvent,
} from '@legendapp/list/react'
import { LatestRequest } from '@app/common/features/cancellation/latest-request'
import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import { runTask } from '@app/common/features/core/logic/logic-task'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { JSONContent } from '@tiptap/react'
import { getSearchHighlightPattern } from '@/features/editor/ui'
import { getMarkdownSearchSegments } from '../markdown/chat-markdown'
import { getEditorSearchSegments } from './message-text'

export type TimelineRow = {
    id: number
    role: 'user' | 'assistant'
    text: string
    content: JSONContent
}
type QuoteSelection = { messageId: number; text: string; rect: DOMRect }
type TimelineInputs = {
    threadLoadState: TaskState
    rows: TimelineRow[]
    targetMessageId?: number
    disableAutoScroll?: boolean
    canQuote: boolean
    onQuote: (messageId: number, text: string) => Promise<void>
    onScrolledChange?: (scrolled: boolean) => void
}
type TimelineState = {
    atEnd: boolean
    openingIndex?: number
    /**
     * Whether the list keeps the latest message in view, as in T3 Code. The
     * reader's own upward scroll releases it; reaching the end again re-arms it.
     */
    following: boolean
    findOpen: boolean
    findQuery: string
    matchingRows: number[]
    activeMatch: number
    quote: QuoteSelection | null
    quotePending: boolean
    error: string | null
}
type TimelineDependencies = Pick<ExtUIContextType, 'bgModules'> & {
    initialInputs: TimelineInputs
}
const UP_KEYS = new Set(['PageUp', 'Home', 'ArrowUp'])
// Wide enough for an overlay scrollbar, which takes no layout space.
const SCROLLBAR_HIT_PX = 16

export class TimelineLogic extends Logic<TimelineDependencies, TimelineState> {
    private list: LegendListRef | null = null
    private viewport: HTMLDivElement | null = null
    private findInput: HTMLInputElement | null = null
    private header: HTMLDivElement | null = null
    /** Released while at the end: re-arms only after leaving it and coming back. */
    private releasedAtEnd = false
    private scrollOwnerSignal = this.signal
    private scrollRequest = new LatestRequest(this.scrollOwnerSignal)

    constructor(deps: TimelineDependencies) {
        const { rows, targetMessageId, disableAutoScroll } = deps.initialInputs
        const index = rows.findLastIndex((row) => row.role === 'user')
        const openingIndex =
            deps.initialInputs.threadLoadState === 'success' &&
            !disableAutoScroll &&
            targetMessageId == null &&
            index >= 0
                ? index
                : undefined
        super({
            deps,
            initialState: {
                atEnd: true,
                openingIndex,
                following: openingIndex == null && targetMessageId == null,
                findOpen: false,
                findQuery: '',
                matchingRows: [],
                activeMatch: 0,
                quote: null,
                quotePending: false,
                error: null,
            },
        })
        this.releasedAtEnd = openingIndex != null
    }

    setList = (list: LegendListRef | null): void => {
        this.list = list
    }
    setViewport = (element: HTMLDivElement | null): void => {
        this.viewport = element
    }
    setFindInput = (element: HTMLInputElement | null): void => {
        this.findInput = element
        if (element && this.state.findOpen) element.focus()
    }

    protected onInputsChange(previous: TimelineInputs): void {
        if (previous.rows !== this.currentInputs.rows && this.state.findQuery)
            this.updateMatches()
        if (previous.targetMessageId !== this.currentInputs.targetMessageId)
            void this.scrollToTarget()
    }

    protected async onInitialize(): Promise<void> {
        if (this.scrollOwnerSignal !== this.signal) {
            this.scrollOwnerSignal = this.signal
            this.scrollRequest = new LatestRequest(this.scrollOwnerSignal)
        }
        this.setState({ quotePending: false })
    }

    setHeader = (element: HTMLDivElement | null): void => {
        this.header = element
    }

    onLoad(): Promise<void> {
        if (this.currentInputs.targetMessageId != null) {
            return this.scrollToTarget()
        }
        // Rows supply their own padding. Also clear the floating search bar.
        const index = this.state.openingIndex
        if (index != null && this.header?.offsetHeight) {
            return this.scrollToRow(index, this.header.offsetHeight)
        }
        return Promise.resolve()
    }

    private scrollToTarget(): Promise<void> {
        const index = this.currentInputs.rows.findIndex(
            (row) => row.id === this.currentInputs.targetMessageId,
        )
        if (index < 0) return Promise.resolve()
        return this.scrollToRow(index)
    }

    private startScrollRequest(): AbortSignal {
        if (this.scrollOwnerSignal !== this.signal) {
            this.scrollOwnerSignal = this.signal
            this.scrollRequest = new LatestRequest(this.scrollOwnerSignal)
        }
        return this.scrollRequest.start()
    }

    private scrollToRow(index: number, headerHeight?: number): Promise<void> {
        const signal = this.startScrollRequest()
        if (signal.aborted) return Promise.resolve()
        return runTask({
            name: 'scrollToRow',
            signal,
            deps: this.deps,
            task: () => this.scrollToRowEffect(index, signal, headerHeight),
        }).then(() => undefined)
    }

    private scrollToRowEffect(
        index: number,
        signal: AbortSignal,
        headerHeight?: number,
    ): Effect.Effect<void, never> {
        return Effect.gen({ self: this }, function* () {
            // Moving to a message leaves the end, so the list stops following it.
            this.releasedAtEnd = false
            if (this.state.following) this.setState({ following: false })
            const list = this.list
            if (list) {
                yield* Effect.tryPromise({
                    try: () =>
                        list.scrollToIndex({
                            index,
                            animated: false,
                            viewPosition: headerHeight == null ? 0.25 : 0,
                            viewOffset: headerHeight,
                        }),
                    catch: (error) => error,
                }).pipe(
                    Effect.catch((error) =>
                        Effect.sync(() => {
                            this.captureFailure({
                                error,
                                context: 'Navigate chat message',
                                signal,
                            })
                        }),
                    ),
                )
            }
            if (signal.aborted) return
            if (this.state.findQuery) {
                const messageId = this.currentInputs.rows[index]?.id
                const occurrence = this.state.matchingRows
                    .slice(0, this.state.activeMatch)
                    .filter((row) => row === index).length
                const marks = this.viewport?.querySelectorAll<HTMLElement>(
                    `#message-${messageId} [data-chat-message-body] [data-chat-search-match]`,
                )
                marks?.[occurrence]?.scrollIntoView({ block: 'nearest' })
            }
        })
    }

    onScroll = ({
        nativeEvent,
    }: NativeSyntheticEvent<NativeScrollEvent>): void => {
        const { contentOffset, contentSize, layoutMeasurement } = nativeEvent
        const atEnd =
            contentSize.height - layoutMeasurement.height - contentOffset.y < 48
        let following = this.state.following
        if (!following) {
            if (!atEnd) this.releasedAtEnd = false
            else if (!this.releasedAtEnd) following = true
        }
        if (
            atEnd !== this.state.atEnd ||
            following !== this.state.following ||
            this.state.quote != null
        )
            this.setState({ atEnd, following, quote: null })
        this.currentInputs.onScrolledChange?.(contentOffset.y > 0)
    }

    /** The reader scrolled up, so the list stops pulling them to the end. */
    private releaseFollow(): void {
        const node = this.list?.getScrollableNode()
        if (!this.state.following || !node || node.scrollTop <= 0) return
        this.releasedAtEnd = this.isNodeAtEnd(node)
        this.setState({ following: false })
    }

    private isNodeAtEnd(node: HTMLElement): boolean {
        return node.scrollHeight - node.clientHeight - node.scrollTop < 48
    }

    onWheel = (event: { ctrlKey: boolean; deltaY: number }): void => {
        if (!event.ctrlKey && event.deltaY < 0) this.releaseFollow()
    }

    // Touch direction is not observable; an upward drag leaves the end band.
    onTouchMove = (): void => {
        const node = this.list?.getScrollableNode()
        if (node && !this.isNodeAtEnd(node)) this.releaseFollow()
    }

    // Scrollbar drags produce no wheel or touch events.
    onPointerDown = (event: { target: EventTarget; clientX: number }): void => {
        const node = this.list?.getScrollableNode()
        if (!node || event.target !== node) return
        const fromRightEdge = node.getBoundingClientRect().right - event.clientX
        if (
            fromRightEdge <=
            Math.max(SCROLLBAR_HIT_PX, node.offsetWidth - node.clientWidth)
        )
            this.releaseFollow()
    }

    async jumpToLatest(): Promise<void> {
        const list = this.list
        if (!list) return
        const wasFollowing = this.state.following
        const signal = this.signal
        this.releasedAtEnd = false
        this.setState({ following: true, error: null })
        try {
            await list.scrollToEnd({ animated: false })
        } catch (error) {
            this.captureFailure({
                error,
                context: 'Jump to latest chat message',
                signal,
            })
            if (!signal.aborted && !wasFollowing && !this.state.atEnd) {
                this.setState({ following: false })
            }
            return
        }
        if (signal.aborted) return
        this.setState({ atEnd: true })
    }

    onKeyDown = (event: {
        metaKey: boolean
        ctrlKey: boolean
        shiftKey: boolean
        key: string
        preventDefault: () => void
    }): void => {
        if (
            (event.metaKey || event.ctrlKey) &&
            event.key.toLowerCase() === 'f'
        ) {
            event.preventDefault()
            this.setState({ findOpen: true })
            this.findInput?.focus()
        }
        if (event.key === 'Escape') this.closeFind()
        if (UP_KEYS.has(event.key) || (event.key === ' ' && event.shiftKey))
            this.releaseFollow()
    }

    setFindOpen = (open: boolean): void => {
        this.setState({ findOpen: open })
        if (open) this.findInput?.focus()
    }
    closeFind = (): void =>
        this.setState({
            findOpen: false,
            findQuery: '',
            matchingRows: [],
            activeMatch: 0,
        })
    setFindQuery = (query: string): void => {
        this.setState({ findQuery: query, activeMatch: 0 })
        this.updateMatches()
        if (this.state.matchingRows.length)
            void this.scrollToRow(this.state.matchingRows[0])
    }

    private updateMatches(): void {
        const pattern = getSearchHighlightPattern({
            query: this.state.findQuery,
            literal: true,
        })
        const matchingRows = pattern
            ? this.currentInputs.rows.flatMap((row, index) => {
                  const matches: number[] = []
                  const segments =
                      row.role === 'user'
                          ? getEditorSearchSegments(row.content)
                          : getMarkdownSearchSegments(row.text)
                  for (const segment of segments) {
                      for (const _match of segment.matchAll(pattern))
                          matches.push(index)
                  }
                  return matches
              })
            : []
        this.setState({
            matchingRows,
            activeMatch: Math.min(
                this.state.activeMatch,
                Math.max(0, matchingRows.length - 1),
            ),
        })
    }

    moveFind(direction: number): void {
        const count = this.state.matchingRows.length
        if (!count) return
        const activeMatch = (this.state.activeMatch + direction + count) % count
        this.setState({ activeMatch })
        void this.scrollToRow(this.state.matchingRows[activeMatch])
    }

    captureSelection = (): void => {
        if (!this.currentInputs.canQuote || !this.viewport) return
        const root = this.viewport.getRootNode()
        const selection =
            'getSelection' in root && typeof root.getSelection === 'function'
                ? (root.getSelection() as Selection | null)
                : this.viewport.ownerDocument.getSelection()
        if (!selection || selection.isCollapsed || !selection.rangeCount) {
            this.clearQuote()
            return
        }
        const range = selection.getRangeAt(0)
        const ancestor = range.commonAncestorContainer
        const source = (
            ancestor instanceof Element ? ancestor : ancestor.parentElement
        )?.closest<HTMLElement>('[data-assistant-citation-source]')
        if (
            !source ||
            !this.viewport.contains(source) ||
            !source.contains(range.startContainer) ||
            !source.contains(range.endContainer)
        ) {
            this.clearQuote()
            return
        }
        const text = selection.toString().trim()
        if (!text) {
            this.clearQuote()
            return
        }
        const messageId = Number(source.dataset.assistantCitationSource)
        if (Number.isFinite(messageId))
            this.setState({
                quote: { messageId, text, rect: range.getBoundingClientRect() },
                error: null,
            })
    }

    clearQuote = (): void => this.setState({ quote: null })
    async citeSelection(): Promise<void> {
        const quote = this.state.quote
        if (!quote || this.state.quotePending) return
        const signal = this.signal
        this.setState({ quotePending: true, error: null })
        try {
            await this.currentInputs.onQuote(quote.messageId, quote.text)
            if (signal.aborted) return
            this.setState({ quote: null })
        } catch (error) {
            this.captureFailure({
                error,
                context: 'Quote assistant message',
                signal,
            })
        } finally {
            if (!signal.aborted) this.setState({ quotePending: false })
        }
    }

    private captureFailure({
        error,
        context,
        signal,
    }: {
        error: unknown
        context: string
        signal: AbortSignal
    }): void {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: { context, errorClass: 'red' },
        })
        if (signal.aborted) return
        this.setState({
            error: error instanceof Error ? error.message : String(error),
        })
    }
}
