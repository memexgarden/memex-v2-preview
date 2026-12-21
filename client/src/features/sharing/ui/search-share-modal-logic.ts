import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { SharedSearchLinkListItem } from '@app/common/features/sharing/types'

export interface SearchShareModalLogicDependencies {
    onUpdateExistingLink: (params: {
        link: SharedSearchLinkListItem
        title?: string
        description?: string
    }) => Promise<void> | void
}

export interface SearchShareModalLogicState {
    editingTitleLinkId: string | null
    editingDescriptionLinkId: string | null
    titleDraft: string
    descriptionDraft: string
    savingTitleLinkId: string | null
    savingDescriptionLinkId: string | null
    saveTitleState: TaskState
    saveTitleError: string | null
    saveDescriptionState: TaskState
    saveDescriptionError: string | null
}

export type SearchShareModalLogicDeps = Record<never, never>
export type SearchShareModalLogicProps = SearchShareModalLogicDependencies

export class SearchShareModalLogic extends Logic<
    SearchShareModalLogicDeps & {
        initialInputs: SearchShareModalLogicProps
    },
    SearchShareModalLogicState
> {
    private titleSaveTask: Promise<void> | null = null
    private descriptionSaveTask: Promise<void> | null = null

    constructor(
        deps: SearchShareModalLogicDeps & {
            initialInputs: SearchShareModalLogicProps
        },
    ) {
        super({
            deps,
            initialState: {
                editingTitleLinkId: null,
                editingDescriptionLinkId: null,
                titleDraft: '',
                descriptionDraft: '',
                savingTitleLinkId: null,
                savingDescriptionLinkId: null,
                saveTitleState: 'pristine',
                saveTitleError: null,
                saveDescriptionState: 'pristine',
                saveDescriptionError: null,
            },
        })
    }

    startEditingTitle = (link: SharedSearchLinkListItem): void => {
        this.setState({
            editingTitleLinkId: link.sharedResourceId,
            titleDraft: link.title ?? '',
        })
    }

    cancelEditingTitle = (): void => {
        this.setState({ editingTitleLinkId: null, titleDraft: '' })
    }

    setTitleDraft = (titleDraft: string): void => {
        this.setState({ titleDraft })
    }

    startEditingDescription = (link: SharedSearchLinkListItem): void => {
        this.setState({
            editingDescriptionLinkId: link.sharedResourceId,
            descriptionDraft: link.description ?? '',
        })
    }

    cancelEditingDescription = (): void => {
        this.setState({
            editingDescriptionLinkId: null,
            descriptionDraft: '',
        })
    }

    setDescriptionDraft = (descriptionDraft: string): void => {
        this.setState({ descriptionDraft })
    }

    saveTitle = async (link: SharedSearchLinkListItem): Promise<void> => {
        const title = this.state.titleDraft
        while (this.titleSaveTask) {
            await this.titleSaveTask
        }
        let taskFailure: { error: unknown } | undefined
        const operation = (async () => {
            this.setState({ savingTitleLinkId: link.sharedResourceId })
            try {
                await this.currentInputs.onUpdateExistingLink({
                    link,
                    title,
                    description: link.description,
                })
                this.cancelEditingTitle()
            } catch (error) {
                taskFailure = { error }
                throw error
            } finally {
                this.setState({ savingTitleLinkId: null })
            }
        })()
        const task = Promise.all([
            this.executeTask('saveTitle', () => operation),
            operation.catch(() => undefined),
        ]).then(() => undefined)
        this.titleSaveTask = task
        try {
            await task
        } finally {
            if (this.titleSaveTask === task) this.titleSaveTask = null
        }
        if (taskFailure) throw taskFailure.error
    }

    saveDescription = async (link: SharedSearchLinkListItem): Promise<void> => {
        const description = this.state.descriptionDraft
        while (this.descriptionSaveTask) {
            await this.descriptionSaveTask
        }
        let taskFailure: { error: unknown } | undefined
        const operation = (async () => {
            this.setState({ savingDescriptionLinkId: link.sharedResourceId })
            try {
                await this.currentInputs.onUpdateExistingLink({
                    link,
                    title: link.title,
                    description,
                })
                this.cancelEditingDescription()
            } catch (error) {
                taskFailure = { error }
                throw error
            } finally {
                this.setState({ savingDescriptionLinkId: null })
            }
        })()
        const task = Promise.all([
            this.executeTask('saveDescription', () => operation),
            operation.catch(() => undefined),
        ]).then(() => undefined)
        this.descriptionSaveTask = task
        try {
            await task
        } finally {
            if (this.descriptionSaveTask === task) {
                this.descriptionSaveTask = null
            }
        }
        if (taskFailure) throw taskFailure.error
    }

    handleTitleKeyDown = (
        event: { key: string; preventDefault(): void },
        link: SharedSearchLinkListItem,
    ): void => {
        if (event.key === 'Enter') {
            event.preventDefault()
            void this.saveTitle(link)
            return
        }
        if (event.key === 'Escape') {
            event.preventDefault()
            this.cancelEditingTitle()
        }
    }

    handleDescriptionKeyDown = (
        event: { key: string; preventDefault(): void },
        link: SharedSearchLinkListItem,
    ): void => {
        if (event.key === 'Enter') {
            event.preventDefault()
            void this.saveDescription(link)
            return
        }
        if (event.key === 'Escape') {
            event.preventDefault()
            this.cancelEditingDescription()
        }
    }
}
