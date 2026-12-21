import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import type {
    CurrentWindowTabImportPreview,
    SupportedCurrentWindowTabImportPreview,
} from '@/features/page-interactions/services/types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { TagsReader } from '@/features/tag-picker/types'

export type CurrentWindowTabImportList = 'supported' | 'unsupported'

export interface CurrentWindowTabImportOverlayState {
    preview: CurrentWindowTabImportPreview | null
    activeList: CurrentWindowTabImportList
    removedSupportedTabIds: number[]
    selectedTagIds: string[]
    tagPickerTarget: HTMLElement | null
    hoveringTagId: string | null
    loadState: TaskState
    loadError: string | null
    saveState: TaskState
    saveError: string | null
}

interface CurrentWindowTabImportOverlayLogicDependencies {
    bgModules: ExtUIContextType['bgModules']
    tags: TagsReader
    initialInputs: { onCloseOverlay(): void }
}

export class CurrentWindowTabImportOverlayLogic extends Logic<
    CurrentWindowTabImportOverlayLogicDependencies,
    CurrentWindowTabImportOverlayState
> {
    constructor(deps: CurrentWindowTabImportOverlayLogicDependencies) {
        super({
            deps,
            initialState: {
                preview: null,
                activeList: 'supported',
                removedSupportedTabIds: [],
                selectedTagIds: [],
                tagPickerTarget: null,
                hoveringTagId: null,
                loadState: 'pristine',
                loadError: null,
                saveState: 'pristine',
                saveError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        void this.loadPreview()
        window.addEventListener('keydown', this.handleWindowKeyDown, true)
        this.registerCleanup(() => {
            window.removeEventListener(
                'keydown',
                this.handleWindowKeyDown,
                true,
            )
        })
    }

    /** Escape and Enter work across the page. Focused controls handle their own Enter. */
    private handleWindowKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Enter') {
            const path = event.composedPath()
            const isInside = (attribute: string) =>
                path.some(
                    (target) =>
                        target instanceof Element &&
                        target.hasAttribute(attribute),
                )
            if (
                isInside('data-current-window-tab-import-tag-picker') ||
                (isInside('data-current-window-tab-import') &&
                    path.some((target) => target instanceof HTMLButtonElement))
            ) {
                return
            }
        }

        this.handleKeyDown(event, this.getImportableSupportedTabs())
    }

    loadPreview = async () => {
        if (this.state.loadState === 'running') {
            return
        }

        this.setState({ saveError: null })
        await this.executeTask('load', async () => {
            try {
                const preview =
                    await this.deps.bgModules.pageInteractions.getCurrentWindowTabImportPreview()
                this.setState({
                    preview,
                    removedSupportedTabIds: [],
                    activeList:
                        preview.supportedTabs.length > 0
                            ? 'supported'
                            : 'unsupported',
                })
            } catch (error) {
                throw error instanceof Error
                    ? error
                    : new Error('Could not load tabs.')
            }
        })
    }

    activateList = (activeList: CurrentWindowTabImportList) => {
        this.setActiveList(
            activeList === this.state.activeList
                ? activeList === 'supported'
                    ? 'unsupported'
                    : 'supported'
                : activeList,
        )
    }

    setActiveList = (activeList: CurrentWindowTabImportList) => {
        this.setState({ activeList })
    }

    removeSupportedTab = (tabId: number) => {
        if (this.state.removedSupportedTabIds.includes(tabId)) {
            return
        }

        this.setState({
            removedSupportedTabIds: [
                ...this.state.removedSupportedTabIds,
                tabId,
            ],
        })
    }

    getImportableSupportedTabs() {
        const removedTabIds = new Set(this.state.removedSupportedTabIds)

        return (this.state.preview?.supportedTabs ?? []).filter(
            (tab) => !removedTabIds.has(tab.tabId),
        )
    }

    toggleSelectedTag = (tag: TagEntity) => {
        const selectedTagIds = new Set(this.state.selectedTagIds)
        if (selectedTagIds.has(tag.id)) {
            selectedTagIds.delete(tag.id)
        } else {
            selectedTagIds.add(tag.id)
        }
        this.setState({ selectedTagIds: [...selectedTagIds] })
    }

    removeSelectedTag = (tagId: string) => {
        const selectedTagIds = this.state.selectedTagIds.filter(
            (selectedTagId) => selectedTagId !== tagId,
        )
        this.setState({ selectedTagIds })
    }

    openTagPicker = (tagPickerTarget: HTMLElement) => {
        this.setState({
            tagPickerTarget:
                this.state.tagPickerTarget === tagPickerTarget
                    ? null
                    : tagPickerTarget,
        })
    }

    closeTagPicker = () => {
        this.setState({ tagPickerTarget: null })
    }

    setHoveringTagId = (hoveringTagId: string | null) => {
        this.setState({ hoveringTagId })
    }

    private getSelectedTagNames(): string[] {
        return this.state.selectedTagIds
            .map((tagId) => this.deps.tags.state.tagEntities[tagId])
            .filter((tag): tag is TagEntity => tag != null)
            .map((tag) => tag.name)
    }

    cancel = () => {
        if (this.state.saveState !== 'running') {
            this.currentInputs.onCloseOverlay()
        }
    }

    confirmImport = async (
        supportedTabs: SupportedCurrentWindowTabImportPreview[] = this.getImportableSupportedTabs(),
    ) => {
        if (supportedTabs.length === 0 || this.state.saveState === 'running') {
            return
        }

        const signal = this.signal
        this.setState({ loadError: null })
        await this.executeTask('save', async () => {
            const tagNames = this.getSelectedTagNames()
            let result
            try {
                result =
                    await this.deps.bgModules.pageInteractions.saveCurrentWindowTabs(
                        {
                            tabIds: supportedTabs.map((tab) => tab.tabId),
                            ...(tagNames.length > 0 ? { tagNames } : {}),
                        },
                    )
            } catch (error) {
                this.captureSaveError(error)
                throw new Error('Could not import tabs.')
            }

            const failedResults = result.results.filter((item) => !item.ok)
            if (failedResults.length > 0) {
                this.captureSaveError(
                    new AggregateError(
                        failedResults.map((item) => new Error(item.error)),
                        'Some tabs could not be imported.',
                    ),
                )
            }
            if (signal.aborted) {
                return
            }

            const failedCount =
                supportedTabs.length - result.acceptedTabIds.length
            if (failedCount > 0) {
                this.setState({
                    removedSupportedTabIds: [
                        ...new Set([
                            ...this.state.removedSupportedTabIds,
                            ...result.acceptedTabIds,
                        ]),
                    ],
                })
                throw new Error(
                    `Could not import ${failedCount} of ${supportedTabs.length} tabs.`,
                )
            }
            this.currentInputs.onCloseOverlay()
        })
    }

    private captureSaveError(error: unknown): void {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'current-window-tab-import:save',
                errorClass: 'red',
            },
        })
    }

    handleKeyDown = (
        event: KeyboardEvent,
        supportedTabs?: SupportedCurrentWindowTabImportPreview[],
    ) => {
        if (event.key === 'Escape') {
            event.preventDefault()
            if (this.state.tagPickerTarget) {
                this.closeTagPicker()
                return
            }
            this.cancel()
            return
        }

        if (event.key !== 'Enter') {
            return
        }

        if (this.state.tagPickerTarget) {
            return
        }

        event.preventDefault()
        void this.confirmImport(supportedTabs)
    }
}
