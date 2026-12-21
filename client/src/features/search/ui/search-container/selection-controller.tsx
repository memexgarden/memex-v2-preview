import { useSyncExternalStore } from 'react'
import type { SearchPersistenceBackgroundRemoteInterface } from '../../background/types'

const EMPTY_SELECTED_CONTENT_IDS: string[] = []
const EMPTY_SELECTED_CONTENT_ID_SET = new Set<string>()
const INACTIVE_RESULTS_LIST_SELECTION_SNAPSHOT = {
    isSelectionViewActive: false,
    selectedContentIds: EMPTY_SELECTED_CONTENT_IDS,
}

export type SearchSelectionState = {
    selectedContentIds: string[]
    selectedContentIdSet: ReadonlySet<string>
    lastClickedIndex?: number
    isSelectionViewActive: boolean
}

export class SearchSelectionController {
    private state: SearchSelectionState = {
        selectedContentIds: EMPTY_SELECTED_CONTENT_IDS,
        selectedContentIdSet: EMPTY_SELECTED_CONTENT_ID_SET,
        lastClickedIndex: undefined,
        isSelectionViewActive: false,
    }

    private listeners = new Set<() => void>()

    constructor(
        private readonly persistence: Pick<
            SearchPersistenceBackgroundRemoteInterface,
            'getSelectedContentIds' | 'setSelectedContentIds'
        >,
    ) {}

    subscribe = (listener: () => void) => {
        this.listeners.add(listener)
        return () => {
            this.listeners.delete(listener)
        }
    }

    getStateSnapshot = (): SearchSelectionState => this.state

    async initializeFromStorage(): Promise<void> {
        const persistedIds = await this.persistence.getSelectedContentIds()

        if (!persistedIds || !Array.isArray(persistedIds)) {
            return
        }

        this.setSelectedContentIds(persistedIds, {
            persist: false,
            resetLastClickedIndex: true,
        })
    }

    getResultsListSelectionSnapshot(): {
        isSelectionViewActive: boolean
        selectedContentIds: string[]
    } {
        if (!this.state.isSelectionViewActive) {
            return INACTIVE_RESULTS_LIST_SELECTION_SNAPSHOT
        }

        return this.state
    }

    setSelectionViewActive(
        isSelectionViewActive: boolean,
    ): SearchSelectionState {
        return this.commitState({
            ...this.state,
            isSelectionViewActive:
                this.state.selectedContentIds.length > 0 &&
                isSelectionViewActive,
        })
    }

    toggleSelectionView(): SearchSelectionState {
        return this.setSelectionViewActive(!this.state.isSelectionViewActive)
    }

    clearSelection(options?: { persist?: boolean }): SearchSelectionState {
        return this.commitState(
            {
                selectedContentIds: EMPTY_SELECTED_CONTENT_IDS,
                selectedContentIdSet: EMPTY_SELECTED_CONTENT_ID_SET,
                lastClickedIndex: undefined,
                isSelectionViewActive: false,
            },
            options,
        )
    }

    setSelectedContentIds(
        selectedContentIds: string[],
        options?: {
            persist?: boolean
            lastClickedIndex?: number
            resetLastClickedIndex?: boolean
            isSelectionViewActive?: boolean
        },
    ): SearchSelectionState {
        const normalizedSelectedContentIds =
            normalizeSelectedContentIds(selectedContentIds)
        const shouldResetLastClickedIndex =
            options?.resetLastClickedIndex === true
        const lastClickedIndex = shouldResetLastClickedIndex
            ? undefined
            : (options?.lastClickedIndex ?? this.state.lastClickedIndex)
        const isSelectionViewActive =
            normalizedSelectedContentIds.length === 0
                ? false
                : (options?.isSelectionViewActive ??
                  this.state.isSelectionViewActive)

        if (
            isSelectionStateEqual(this.state, {
                selectedContentIds: normalizedSelectedContentIds,
                selectedContentIdSet: this.state.selectedContentIdSet,
                lastClickedIndex,
                isSelectionViewActive,
            })
        ) {
            return this.state
        }

        return this.commitState(
            {
                selectedContentIds: normalizedSelectedContentIds,
                selectedContentIdSet:
                    normalizedSelectedContentIds.length > 0
                        ? new Set(normalizedSelectedContentIds)
                        : EMPTY_SELECTED_CONTENT_ID_SET,
                lastClickedIndex,
                isSelectionViewActive,
            },
            options,
        )
    }

    removeSelectedContentId(
        contentId: string,
        options?: { persist?: boolean },
    ): SearchSelectionState {
        if (!this.state.selectedContentIdSet.has(contentId)) {
            return this.state
        }

        return this.setSelectedContentIds(
            this.state.selectedContentIds.filter((id) => id !== contentId),
            options,
        )
    }

    toggleSelection(
        contentId: string,
        options?: { index?: number; mode?: 'append' | 'replace' | 'remove' },
    ): SearchSelectionState {
        const currentSelectedContentIds = this.state.selectedContentIds
        let nextSelectedContentIds: string[]

        if (options?.mode === 'replace') {
            nextSelectedContentIds = [contentId]
        } else if (options?.mode === 'remove') {
            nextSelectedContentIds = currentSelectedContentIds.filter(
                (id) => id !== contentId,
            )
        } else if (options?.mode === 'append') {
            nextSelectedContentIds = this.state.selectedContentIdSet.has(
                contentId,
            )
                ? currentSelectedContentIds
                : [...currentSelectedContentIds, contentId]
        } else if (this.state.selectedContentIdSet.has(contentId)) {
            nextSelectedContentIds = currentSelectedContentIds.filter(
                (id) => id !== contentId,
            )
        } else {
            nextSelectedContentIds = [...currentSelectedContentIds, contentId]
        }

        return this.setSelectedContentIds(nextSelectedContentIds, {
            lastClickedIndex: options?.index,
        })
    }

    selectRange(index: number, resultIds: string[]): SearchSelectionState {
        const anchorIndex =
            this.state.lastClickedIndex ??
            getLastSelectedResultIndex(this.state.selectedContentIds, resultIds)

        if (anchorIndex == null) {
            const contentId = resultIds[index]
            if (!contentId) {
                return this.state
            }

            return this.toggleSelection(contentId, { index })
        }

        const start = Math.min(anchorIndex, index)
        const end = Math.max(anchorIndex, index)
        const idsToSelect = resultIds.slice(start, end + 1)

        return this.setSelectedContentIds(
            [...this.state.selectedContentIds, ...idsToSelect],
            {
                lastClickedIndex: index,
            },
        )
    }

    private commitState(
        nextState: SearchSelectionState,
        options?: { persist?: boolean },
    ): SearchSelectionState {
        const previousState = this.state

        if (isSelectionStateEqual(previousState, nextState)) {
            return previousState
        }

        this.state = nextState
        for (const listener of this.listeners) {
            listener()
        }

        if (
            options?.persist !== false &&
            !areStringArraysEqual(
                previousState.selectedContentIds,
                nextState.selectedContentIds,
            )
        ) {
            void this.persistence.setSelectedContentIds(
                nextState.selectedContentIds,
            )
        }

        return this.state
    }
}

export function useSearchSelectionValue<T>(
    controller: SearchSelectionController,
    getSnapshot: (state: SearchSelectionState) => T,
): T {
    return useSyncExternalStore(controller.subscribe, () =>
        getSnapshot(controller.getStateSnapshot()),
    )
}

export function useSearchResultsListSelection(
    controller: SearchSelectionController,
): {
    isSelectionViewActive: boolean
    selectedContentIds: string[]
} {
    return useSyncExternalStore(controller.subscribe, () =>
        controller.getResultsListSelectionSnapshot(),
    )
}

function normalizeSelectedContentIds(selectedContentIds: string[]): string[] {
    if (selectedContentIds.length === 0) {
        return EMPTY_SELECTED_CONTENT_IDS
    }

    return Array.from(new Set(selectedContentIds))
}

function getLastSelectedResultIndex(
    selectedContentIds: string[],
    resultIds: string[],
): number | undefined {
    const lastSelectedContentId =
        selectedContentIds[selectedContentIds.length - 1]
    if (!lastSelectedContentId) {
        return undefined
    }

    const index = resultIds.indexOf(lastSelectedContentId)
    return index === -1 ? undefined : index
}

function isSelectionStateEqual(
    previousState: SearchSelectionState,
    nextState: SearchSelectionState,
): boolean {
    return (
        previousState.isSelectionViewActive ===
            nextState.isSelectionViewActive &&
        previousState.lastClickedIndex === nextState.lastClickedIndex &&
        areStringArraysEqual(
            previousState.selectedContentIds,
            nextState.selectedContentIds,
        )
    )
}

function areStringArraysEqual(left: string[], right: string[]): boolean {
    if (left === right) {
        return true
    }

    if (left.length !== right.length) {
        return false
    }

    return left.every((value, index) => value === right[index])
}
