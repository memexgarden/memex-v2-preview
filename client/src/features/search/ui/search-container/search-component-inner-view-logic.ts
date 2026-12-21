import { DomHost } from '@/features/core/logic/dom-host'
import { Logic } from '@app/common/features/core/logic/logic'
import { SearchSelectionController } from './selection-controller'
import type { SearchPersistenceBackgroundRemoteInterface } from '../../background/types'

export type SearchResultsNavigationScrollRequest = {
    key: number
    previousSelectedIndex?: number
}

export class SearchComponentInnerViewLogic extends Logic<
    object & {
        initialInputs: {
            persistence: Pick<
                SearchPersistenceBackgroundRemoteInterface,
                'getSelectedContentIds' | 'setSelectedContentIds'
            >
            initialDashboardSearchComposerOverlayHeight: number
            initialFocusRequestKey?: string | number
        }
    },
    {
        ownedSelectionController: SearchSelectionController
        multiSelectActionButtonElement: HTMLButtonElement | null
        navigationScrollRequest: SearchResultsNavigationScrollRequest | null
        dashboardSearchComposerOverlayHeight: number
        initialFocusRequestKey?: string | number
        isGridColumnDropdownOpen: boolean
        isSortDropdownOpen: boolean
        isSearchModeDropdownOpen: boolean
    }
> {
    readonly scrollHost = new DomHost<HTMLDivElement>()
    private scrollContainerBinding: {
        ref: { current: HTMLDivElement | null }
        callback: (element: HTMLDivElement | null) => void
    } | null = null
    /** Annotation cards that can start editing from the Enter key. */
    private readonly annotationEnterEditHandlers = new Map<string, () => void>()
    /** Annotation cards whose editor is open; Enter then belongs to them. */
    private readonly editingAnnotationIds = new Set<string>()

    registerAnnotationEnterEditHandler = (
        resultId: string,
        handler: () => void,
    ): (() => void) => {
        this.annotationEnterEditHandlers.set(resultId, handler)
        return () => {
            if (this.annotationEnterEditHandlers.get(resultId) !== handler) {
                return
            }
            this.annotationEnterEditHandlers.delete(resultId)
        }
    }

    registerEditingAnnotation = (resultId: string): (() => void) => {
        this.editingAnnotationIds.add(resultId)
        return () => {
            this.editingAnnotationIds.delete(resultId)
        }
    }

    isEditingAnnotation = (): boolean => this.editingAnnotationIds.size > 0

    /** Starts editing the selected annotation; false when it cannot. */
    startEditingAnnotationFromKeyboard = (
        selectedResultId: string | undefined,
    ): boolean => {
        if (selectedResultId == null) {
            return false
        }
        const startEditing =
            this.annotationEnterEditHandlers.get(selectedResultId)
        if (startEditing == null) {
            return false
        }
        startEditing()
        return true
    }

    getScrollContainerRef(ref: { current: HTMLDivElement | null }) {
        if (this.scrollContainerBinding?.ref !== ref) {
            this.scrollContainerBinding = {
                ref,
                callback: (element) => {
                    ref.current = element
                    this.scrollHost.attach(element)
                },
            }
        }
        return this.scrollContainerBinding.callback
    }

    constructor(
        deps: object & {
            initialInputs: {
                persistence: Pick<
                    SearchPersistenceBackgroundRemoteInterface,
                    'getSelectedContentIds' | 'setSelectedContentIds'
                >
                initialDashboardSearchComposerOverlayHeight: number
                initialFocusRequestKey?: string | number
            }
        },
    ) {
        super({
            deps,
            initialState: {
                ownedSelectionController: new SearchSelectionController(
                    deps.initialInputs.persistence,
                ),
                multiSelectActionButtonElement: null,
                navigationScrollRequest: null,
                dashboardSearchComposerOverlayHeight:
                    deps.initialInputs
                        .initialDashboardSearchComposerOverlayHeight,
                initialFocusRequestKey:
                    deps.initialInputs.initialFocusRequestKey,
                isGridColumnDropdownOpen: false,
                isSortDropdownOpen: false,
                isSearchModeDropdownOpen: false,
            },
        })
    }

    setMultiSelectActionButtonElement = (
        multiSelectActionButtonElement: HTMLButtonElement | null,
    ): void => this.setState({ multiSelectActionButtonElement })

    setNavigationScrollRequest = (
        navigationScrollRequest: SearchResultsNavigationScrollRequest | null,
    ): void => this.setState({ navigationScrollRequest })

    setDashboardSearchComposerOverlayHeight = (
        dashboardSearchComposerOverlayHeight: number,
    ): void => this.setState({ dashboardSearchComposerOverlayHeight })

    readonly gridColumnAnchor = new DomHost<HTMLButtonElement>()

    setIsGridColumnDropdownOpen = (isGridColumnDropdownOpen: boolean): void =>
        this.setState({
            isGridColumnDropdownOpen,
        })

    readonly sortAnchor = new DomHost<HTMLButtonElement>()

    setIsSortDropdownOpen = (isSortDropdownOpen: boolean): void =>
        this.setState({
            isSortDropdownOpen,
        })

    readonly searchModeAnchor = new DomHost<HTMLElement>()

    setIsSearchModeDropdownOpen = (isSearchModeDropdownOpen: boolean): void =>
        this.setState({
            isSearchModeDropdownOpen,
        })
}
