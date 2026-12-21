import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { Logic } from '@app/common/features/core/logic/logic'

type InputKeyDownEvent = {
    key: string
    stopPropagation: () => void
}

export interface BlocklistLogicDependencies {
    initialValue: string[]
    onSave: (value: string[]) => void
    currentUrl?: string
}

export interface BlocklistLogicState {
    entries: string[]
    inputValue: string
    editingIndex: number | null
    editingValue: string
}

export class BlocklistLogic extends Logic<
    { logger: LoggerServiceInterface } & {
        initialInputs: BlocklistLogicDependencies
    },
    BlocklistLogicState
> {
    constructor(
        deps: { logger: LoggerServiceInterface } & {
            initialInputs: BlocklistLogicDependencies
        },
    ) {
        const props = deps.initialInputs
        super({
            deps,
            initialState: {
                entries: props.initialValue,
                inputValue: '',
                editingIndex: null,
                editingValue: '',
            },
        })
    }
    protected onInputsChange(previous: BlocklistLogicDependencies): void {
        const next = this.currentInputs
        if (previous.initialValue.join(',') !== next.initialValue.join(',')) {
            this.setState({
                entries: next.initialValue,
            })
        }
    }
    setInputValue = (inputValue: string): void =>
        this.setState({
            inputValue,
        })
    setEditing = (editingIndex: number | null, editingValue = ''): void =>
        this.setState({
            editingIndex,
            editingValue,
        })
    setEditingValue = (editingValue: string): void =>
        this.setState({
            editingValue,
        })
    focusEditInput = (element: HTMLInputElement | null): void => {
        element?.focus()
    }
    setEntries = (entries: string[]): void =>
        this.setState({
            entries,
        })
    private saveEntries(entries: string[]): void {
        this.setEntries(entries)
        this.currentInputs.onSave(entries)
    }
    addEntries = (): void => {
        const newEntries = this.state.inputValue
            .split(',')
            .map((item) => item.trim())
            .filter((item) => item.length > 0)
        if (newEntries.length > 0) {
            this.saveEntries([...this.state.entries, ...newEntries])
            this.setInputValue('')
        }
    }
    /** Adds the current page's URL or domain, unless it is an extension page or already listed. */
    quickAdd = (type: 'url' | 'domain'): void => {
        const urlStr = this.currentInputs.currentUrl ?? window.location.href
        try {
            const url = new URL(urlStr)
            if (
                url.protocol === 'chrome-extension:' ||
                url.protocol === 'moz-extension:'
            ) {
                return
            }
            const entryToAdd = type === 'url' ? urlStr : url.hostname
            if (!this.state.entries.includes(entryToAdd)) {
                this.saveEntries([...this.state.entries, entryToAdd])
            }
        } catch {
            this.deps.logger.warn('Invalid URL for quick add')
        }
    }
    deleteEntry = (index: number): void => {
        this.saveEntries(this.state.entries.filter((_, i) => i !== index))
    }
    saveEdit = (index: number): void => {
        const editingValue = this.state.editingValue.trim()
        if (editingValue.length > 0) {
            const updatedEntries = [...this.state.entries]
            updatedEntries[index] = editingValue
            this.saveEntries(updatedEntries)
        }
        this.setEditing(null)
    }
    handleAddInputKeyDown = (event: InputKeyDownEvent): void => {
        event.stopPropagation()
        if (event.key === 'Enter') {
            this.addEntries()
        }
    }
    handleEditInputKeyDown = (
        event: InputKeyDownEvent,
        index: number,
    ): void => {
        event.stopPropagation()
        if (event.key === 'Enter') {
            this.saveEdit(index)
        }
    }
}
