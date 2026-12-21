import { Effect } from 'effect'
import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { runTask } from '@app/common/features/core/logic/logic-task'
import type {
    ChatThreadHistoryCursor,
    ChatThreadHistoryItem,
} from '@app/common/features/ai-chat/storage/types'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import { LatestRequest } from '@/features/cancellation/latest-request'

export type ThreadHistorySectionKey = 'currentPage' | 'allChats'

export interface ThreadHistorySectionState {
    threads: ChatThreadHistoryItem[]
    /** The first page. `pristine` until a shown section loads it. */
    loadState: TaskState
    hasMore: boolean
    loadMoreState: TaskState
}

export interface ThreadHistoryState {
    query: string
    /** The page the sidebar shows has its own section of chats. */
    hasCurrentPageScope: boolean
    collapsed: Record<ThreadHistorySectionKey, boolean>
    sections: Record<ThreadHistorySectionKey, ThreadHistorySectionState>
    threadHiddenDuringDeletion?: string
    loadError: string | null
    /** The scroll area viewport the virtual list scrolls in. */
    scrollElement: Element | null
    /** Offset of the list from the start of the scrolled content. */
    scrollMargin: number
}

/** One entry of the virtual list: section headers, rows and notices. */
export type ThreadHistoryListItem =
    | {
          kind: 'header'
          key: string
          section: ThreadHistorySectionKey
          label: string
          expanded: boolean
      }
    | {
          kind: 'thread'
          key: string
          section: ThreadHistorySectionKey
          thread: ChatThreadHistoryItem
      }
    | { kind: 'empty'; key: string; message: string }
    | { kind: 'loading'; key: string }

export interface ThreadHistoryDependencies {
    bgModules: Pick<
        BackgroundModuleRemoteInterfaces,
        'aiChat' | 'errorHandling'
    >
}

/** Rows the first open shows; scrolling near the end loads the next page. */
const FIRST_PAGE_SIZE = 10
const NEXT_PAGE_SIZE = 20
const LOAD_MORE_THRESHOLD = 3
const SEARCH_DEBOUNCE_MS = 250

const SECTION_LABELS: Record<ThreadHistorySectionKey, string> = {
    currentPage: 'This page',
    allChats: 'All chats',
}

const createSection = (): ThreadHistorySectionState => ({
    threads: [],
    loadState: 'pristine',
    hasMore: false,
    loadMoreState: 'pristine',
})

function shownSections(state: ThreadHistoryState): ThreadHistorySectionKey[] {
    return state.hasCurrentPageScope
        ? ['currentPage', 'allChats']
        : ['allChats']
}

/** Without a page section, all chats show without a header and never fold. */
function isSectionExpanded(
    state: ThreadHistoryState,
    section: ThreadHistorySectionKey,
): boolean {
    return state.hasCurrentPageScope ? !state.collapsed[section] : true
}

export function buildThreadHistoryListItems(
    state: ThreadHistoryState,
): ThreadHistoryListItem[] {
    const items: ThreadHistoryListItem[] = []
    const isSearching = state.query.trim().length > 0
    for (const section of shownSections(state)) {
        const expanded = isSectionExpanded(state, section)
        if (state.hasCurrentPageScope) {
            items.push({
                kind: 'header',
                key: `header:${section}`,
                section,
                label: SECTION_LABELS[section],
                expanded,
            })
        }
        if (!expanded) continue
        const sectionState = state.sections[section]
        const threads = sectionState.threads.filter(
            (thread) => thread.id !== state.threadHiddenDuringDeletion,
        )
        if (threads.length === 0 && sectionState.loadState === 'running') {
            items.push({ kind: 'loading', key: `loading:${section}` })
            continue
        }
        if (
            threads.length === 0 &&
            sectionState.loadState === 'success' &&
            (section === 'currentPage' || isSearching)
        ) {
            items.push({
                kind: 'empty',
                key: `empty:${section}`,
                message:
                    section === 'allChats'
                        ? 'No chats found'
                        : isSearching
                          ? 'No page chats found'
                          : 'No chats from this page yet',
            })
            continue
        }
        for (const thread of threads) {
            items.push({
                kind: 'thread',
                key: `${section}:${thread.id}`,
                section,
                thread,
            })
        }
        if (sectionState.loadMoreState === 'running') {
            items.push({ kind: 'loading', key: `loading-more:${section}` })
        }
    }
    return items
}

/**
 * The chat history list: its search, its foldable sections and their pages.
 * A plugin of the chat Logic with its own state, so loading, paging and
 * folding re-render only the list.
 */
export class ThreadHistoryLogic extends LogicPlugin<
    ThreadHistoryDependencies,
    ThreadHistoryState
> {
    private requestOwnerSignal = this.signal
    private requests = this.createRequests()
    private currentPageContentId: string | undefined
    private searchTimeout: ReturnType<typeof setTimeout> | null = null

    constructor(deps: ThreadHistoryDependencies) {
        super({
            deps,
            initialState: {
                query: '',
                hasCurrentPageScope: false,
                collapsed: { currentPage: false, allChats: true },
                sections: {
                    currentPage: createSection(),
                    allChats: createSection(),
                },
                loadError: null,
                scrollElement: null,
                scrollMargin: 0,
            },
        })
        this.registerCleanup(() => this.clearSearchTimeout())
    }

    protected async onInitialize(): Promise<void> {
        if (this.requestOwnerSignal !== this.signal) {
            this.requestOwnerSignal = this.signal
            this.requests = this.createRequests()
            this.registerCleanup(() => this.clearSearchTimeout())
            this.setState({ sections: this.resetRunningSections() })
        }
    }

    private createRequests(): Record<ThreadHistorySectionKey, LatestRequest> {
        return {
            currentPage: new LatestRequest(this.requestOwnerSignal),
            allChats: new LatestRequest(this.requestOwnerSignal),
        }
    }

    private cancelRequests(): void {
        this.requests.currentPage.cancel()
        this.requests.allChats.cancel()
    }

    private resetRunningSections(): ThreadHistoryState['sections'] {
        const reset = (
            section: ThreadHistorySectionState,
        ): ThreadHistorySectionState =>
            section.loadState !== 'running' &&
            section.loadMoreState !== 'running'
                ? section
                : {
                      ...section,
                      loadState:
                          section.loadState === 'running'
                              ? 'pristine'
                              : section.loadState,
                      loadMoreState:
                          section.loadMoreState === 'running'
                              ? 'pristine'
                              : section.loadMoreState,
                  }
        const currentPage = reset(this.state.sections.currentPage)
        const allChats = reset(this.state.sections.allChats)
        return currentPage === this.state.sections.currentPage &&
            allChats === this.state.sections.allChats
            ? this.state.sections
            : { currentPage, allChats }
    }

    /**
     * Loads the first page of each shown, unfolded section. A folded section
     * loads when it unfolds.
     */
    reload = (params: { currentPageContentId?: string }) => {
        this.clearSearchTimeout()
        this.cancelRequests()
        this.currentPageContentId = params.currentPageContentId
        if (this.signal.aborted) {
            return
        }
        this.setState({
            hasCurrentPageScope: params.currentPageContentId != null,
            loadError: null,
            sections: {
                currentPage: {
                    ...this.state.sections.currentPage,
                    loadState: 'pristine',
                    loadMoreState: 'pristine',
                },
                allChats: {
                    ...this.state.sections.allChats,
                    loadState: 'pristine',
                    loadMoreState: 'pristine',
                },
            },
        })
        for (const section of shownSections(this.state)) {
            if (isSectionExpanded(this.state, section)) {
                void this.loadPage(section)
            }
        }
    }

    /** Attaches the list element and finds the viewport that scrolls it. */
    setListElement = (element: HTMLElement | null) => {
        const scrollElement =
            element?.closest('[data-slot="scroll-area-viewport"]') ?? null
        if (element == null || scrollElement == null) {
            if (this.state.scrollElement != null) {
                this.setState({ scrollElement: null })
            }
            return
        }
        // The content above the list (New chat, search) has a fixed height.
        const scrollMargin =
            element.getBoundingClientRect().top -
            scrollElement.getBoundingClientRect().top +
            scrollElement.scrollTop
        this.setState({ scrollElement, scrollMargin })
    }

    setQuery = (query: string) => {
        this.clearSearchTimeout()
        this.cancelRequests()
        if (!this.signal.aborted) {
            this.searchTimeout = setTimeout(() => {
                this.searchTimeout = null
                if (!this.signal.aborted) {
                    this.reload({
                        currentPageContentId: this.currentPageContentId,
                    })
                }
            }, SEARCH_DEBOUNCE_MS)
        }
        this.setState({
            query,
            sections: this.resetRunningSections(),
        })
    }

    toggleSection = (section: ThreadHistorySectionKey) => {
        this.setState({
            collapsed: {
                ...this.state.collapsed,
                [section]: !this.state.collapsed[section],
            },
        })
        if (
            this.searchTimeout == null &&
            isSectionExpanded(this.state, section) &&
            this.state.sections[section].loadState === 'pristine'
        ) {
            void this.loadPage(section)
        }
    }

    /**
     * Called as the virtual list's rendered range moves. Loads the next page
     * of each section whose end comes within reach.
     */
    handleRenderedRangeEnd = (lastRenderedIndex: number) => {
        if (this.searchTimeout != null || this.signal.aborted) {
            return
        }
        const items = buildThreadHistoryListItems(this.state)
        for (const section of shownSections(this.state)) {
            const sectionState = this.state.sections[section]
            if (!sectionState.hasMore) continue
            const lastRowIndex = items.findLastIndex(
                (item) => item.kind === 'thread' && item.section === section,
            )
            if (
                lastRowIndex !== -1 &&
                lastRenderedIndex >= lastRowIndex - LOAD_MORE_THRESHOLD
            ) {
                void this.loadMore(section)
            }
        }
    }

    hideThreadDuringDeletion = (threadId: string | undefined): void => {
        this.setState({ threadHiddenDuringDeletion: threadId })
    }

    removeThread = (threadId: string): void => {
        const sections = this.state.sections
        const without = (section: ThreadHistorySectionState) => ({
            ...section,
            threads: section.threads.filter((thread) => thread.id !== threadId),
        })
        this.setState({
            sections: {
                currentPage: without(sections.currentPage),
                allChats: without(sections.allChats),
            },
        })
    }

    private loadMore(section: ThreadHistorySectionKey): Promise<void> {
        if (this.searchTimeout != null || this.signal.aborted) {
            return Promise.resolve()
        }
        const sectionState = this.state.sections[section]
        const after = sectionState.threads.at(-1)?.historyCursor
        if (
            after == null ||
            sectionState.loadState !== 'success' ||
            sectionState.loadMoreState === 'running'
        ) {
            return Promise.resolve()
        }
        return this.loadPage(section, after)
    }

    private async loadPage(
        section: ThreadHistorySectionKey,
        after?: ChatThreadHistoryCursor,
    ): Promise<void> {
        const requestSignal = this.requests[section].start()
        if (requestSignal.aborted) {
            return
        }

        const isNextPage = after != null
        const limit = isNextPage ? NEXT_PAGE_SIZE : FIRST_PAGE_SIZE
        const query = this.state.query
        this.setSection(
            section,
            isNextPage
                ? { loadMoreState: 'running' }
                : { loadState: 'running', loadMoreState: 'pristine' },
        )

        const outcome = await runTask({
            name: isNextPage
                ? `loadMore:${section}`
                : `loadFirstPage:${section}`,
            signal: requestSignal,
            deps: this.deps,
            task: () =>
                Effect.tryPromise({
                    try: async () => {
                        const threads = await this.fetchPage({
                            query,
                            section,
                            limit,
                            after,
                            signal: requestSignal,
                        })
                        if (requestSignal.aborted || this.signal.aborted) {
                            return
                        }
                        const hasMore = this.isFullPage(threads, limit, query)
                        this.setSection(
                            section,
                            isNextPage
                                ? {
                                      threads: [
                                          ...this.state.sections[section]
                                              .threads,
                                          ...threads,
                                      ],
                                      hasMore,
                                      loadMoreState: 'success',
                                  }
                                : {
                                      threads,
                                      loadState: 'success',
                                      hasMore,
                                      loadMoreState: 'pristine',
                                  },
                        )
                    },
                    catch: (error) => error,
                }),
        })

        if (
            requestSignal.aborted ||
            this.signal.aborted ||
            outcome.kind === 'interrupted' ||
            outcome.kind === 'success'
        ) {
            return
        }

        const error =
            outcome.kind === 'error'
                ? outcome.error
                : new Error(outcome.message)
        this.reportLoadError(error)
        this.setSection(
            section,
            isNextPage ? { loadMoreState: 'error' } : { loadState: 'error' },
        )
    }

    /** Search requests up to 1,000 results in one page. Only browsing can load more. */
    private isFullPage(
        threads: ChatThreadHistoryItem[],
        pageSize: number,
        query: string,
    ) {
        return query.trim().length === 0 && threads.length === pageSize
    }

    private fetchPage(params: {
        query: string
        section: ThreadHistorySectionKey
        limit: number
        after?: ChatThreadHistoryCursor
        signal: AbortSignal
    }): Promise<ChatThreadHistoryItem[]> {
        return this.deps.bgModules.aiChat.getThreads(
            params.query,
            {
                ...(params.section === 'currentPage' &&
                this.currentPageContentId != null
                    ? { referenceContentEntityId: this.currentPageContentId }
                    : {}),
                limit: params.limit,
                ...(params.after != null ? { after: params.after } : {}),
            },
            { signal: params.signal },
        )
    }

    private setSection(
        section: ThreadHistorySectionKey,
        updates: Partial<ThreadHistorySectionState>,
    ) {
        this.setState({
            sections: {
                ...this.state.sections,
                [section]: { ...this.state.sections[section], ...updates },
            },
        })
    }

    private reportLoadError(error: unknown) {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'Failed to load chat history',
                errorClass: 'red',
            },
        })
        this.setState({
            loadError:
                error instanceof Error
                    ? error.message
                    : 'Failed to load chat history',
        })
    }

    private clearSearchTimeout() {
        if (this.searchTimeout != null) {
            clearTimeout(this.searchTimeout)
            this.searchTimeout = null
        }
    }
}
