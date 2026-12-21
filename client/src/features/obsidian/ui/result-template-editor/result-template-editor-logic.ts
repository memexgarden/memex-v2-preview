import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import {
    OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITION_BY_TYPE,
    type ObsidianImportContentType,
} from '../../../../../touchpoints/obsidian/pull-import-definitions'
import {
    getResultTemplateSetting,
    type ResultTemplateMode,
    type ResultTemplateSetting,
    type ResultTemplateSettings,
} from '@app/common/features/result-templates'

export interface ResultTemplateEditorDependencies {
    initialContentType: ObsidianImportContentType
    settings: ResultTemplateSettings
    showEmbedOption: boolean
    onSave: (settings: ResultTemplateSettings) => Promise<void>
    onClose: () => void
    window: Window
}

export interface ResultTemplateEditorState {
    selectedContentType: ObsidianImportContentType
    mode: ResultTemplateMode
    template: string
    draftSettings: ResultTemplateSettings
    isDraggingPlaceholder: boolean
    placeholderQuery: string
    saveState: TaskState
    saveError: string | null
}

function getInitialContentTypeState(
    contentType: ObsidianImportContentType,
    draftSettings: ResultTemplateSettings,
    showEmbedOption: boolean,
): Omit<ResultTemplateEditorState, 'saveState' | 'saveError'> {
    const setting = getResultTemplateSetting(draftSettings, contentType)
    const mode = showEmbedOption ? setting.mode : 'custom'
    const template =
        mode === 'custom' && setting.template.trim().length === 0
            ? buildStarterTemplate(contentType)
            : setting.template
    const nextDraftSettings = {
        ...draftSettings,
        [contentType]: { mode, template },
    }

    return {
        selectedContentType: contentType,
        mode,
        template,
        draftSettings: nextDraftSettings,
        isDraggingPlaceholder: false,
        placeholderQuery: '',
    }
}

export class ResultTemplateEditorLogic extends Logic<
    Pick<ResultTemplateEditorDependencies, 'window'> & {
        initialInputs: Omit<ResultTemplateEditorDependencies, 'window'>
    },
    ResultTemplateEditorState
> {
    constructor(
        deps: Pick<ResultTemplateEditorDependencies, 'window'> & {
            initialInputs: Omit<ResultTemplateEditorDependencies, 'window'>
        },
    ) {
        const props = deps.initialInputs
        super({
            deps,
            initialState: ((): ResultTemplateEditorState => {
                const draftSettings = { ...props.settings }
                return {
                    ...getInitialContentTypeState(
                        props.initialContentType,
                        draftSettings,
                        props.showEmbedOption,
                    ),
                    isDraggingPlaceholder: false,
                    placeholderQuery: '',
                    saveState: 'pristine',
                    saveError: null,
                }
            })(),
        })
    }

    setPlaceholderQuery = (placeholderQuery: string): void =>
        this.setState({ placeholderQuery })

    setDraggingPlaceholder = (isDraggingPlaceholder: boolean): void =>
        this.setState({ isDraggingPlaceholder })

    handlePlaceholderDragOver = (
        event: {
            dataTransfer: DataTransfer
            preventDefault: () => void
            stopPropagation: () => void
        },
        mimeType: string,
    ): void => {
        if (!event.dataTransfer.types.includes(mimeType)) {
            return
        }

        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'copy'
    }

    handlePlaceholderDragStart = (
        event: {
            dataTransfer: DataTransfer
            stopPropagation: () => void
        },
        path: string,
        mimeType: string,
    ): void => {
        event.stopPropagation()
        event.dataTransfer.effectAllowed = 'copy'
        event.dataTransfer.setData(mimeType, path)
        event.dataTransfer.setData('text/plain', `{{${path}}}`)
        this.setDraggingPlaceholder(true)
    }

    handlePlaceholderDrop = (
        event: {
            dataTransfer: DataTransfer
            preventDefault: () => void
            stopPropagation: () => void
            currentTarget: HTMLTextAreaElement
        },
        mimeType: string,
    ): void => {
        const path = event.dataTransfer.getData(mimeType)
        if (path.length === 0) {
            return
        }
        event.preventDefault()
        event.stopPropagation()
        const textArea = event.currentTarget
        const selectionStart =
            textArea.selectionStart ?? this.state.template.length
        const selectionEnd = textArea.selectionEnd ?? selectionStart
        const placeholder = `{{${path}}}`
        this.insertPlaceholder(path, { selectionStart, selectionEnd })
        this.setDraggingPlaceholder(false)
        this.deps.window.requestAnimationFrame(() => {
            const caretPosition = selectionStart + placeholder.length
            textArea.focus()
            textArea.setSelectionRange(caretPosition, caretPosition)
        })
    }

    selectContentType = (contentType: ObsidianImportContentType): void => {
        this.setState(
            this.getStateForContentType(contentType, this.state.draftSettings),
        )
    }

    setMode = (mode: ResultTemplateMode): void => {
        const template =
            mode === 'custom' && this.state.template.trim().length === 0
                ? buildStarterTemplate(this.state.selectedContentType)
                : this.state.template

        this.setCurrentSetting({ mode, template })
    }

    setTemplate = (template: string): void => {
        this.setCurrentSetting({
            mode: this.state.mode,
            template,
        })
    }

    insertPlaceholder = (
        path: string,
        selection?: { selectionStart: number; selectionEnd: number },
    ): void => {
        const placeholder = `{{${path}}}`
        if (selection != null) {
            this.setCurrentSetting({
                mode: this.state.mode,
                template: `${this.state.template.slice(0, selection.selectionStart)}${placeholder}${this.state.template.slice(selection.selectionEnd)}`,
            })
            return
        }

        const separator = this.state.template.trim().length === 0 ? '' : ' '
        this.setCurrentSetting({
            mode: this.state.mode,
            template: `${this.state.template}${separator}${placeholder}`,
        })
    }

    save = async (): Promise<void> => {
        if (
            this.state.mode === 'custom' &&
            this.state.template.trim().length === 0
        ) {
            return
        }

        const signal = this.signal
        const save = (async () => {
            await this.currentInputs.onSave(this.state.draftSettings)
            if (!signal.aborted) {
                this.currentInputs.onClose()
            }
        })()
        await this.executeTask('save', async () => {
            await save
        })
        await save
    }

    private setCurrentSetting(setting: ResultTemplateSetting): void {
        this.setState({
            mode: setting.mode,
            template: setting.template,
            draftSettings: {
                ...this.state.draftSettings,
                [this.state.selectedContentType]: setting,
            },
        })
    }

    private getStateForContentType(
        contentType: ObsidianImportContentType,
        draftSettings: ResultTemplateSettings,
    ): Omit<ResultTemplateEditorState, 'saveState' | 'saveError'> {
        return {
            ...getInitialContentTypeState(
                contentType,
                draftSettings,
                this.currentInputs.showEmbedOption,
            ),
            isDraggingPlaceholder: this.state?.isDraggingPlaceholder ?? false,
            placeholderQuery: this.state?.placeholderQuery ?? '',
        }
    }
}

function buildStarterTemplate(contentType: ObsidianImportContentType): string {
    const definition =
        OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITION_BY_TYPE.get(contentType)
    const paths = new Set(
        definition?.placeholders.map((placeholder) => placeholder.path) ?? [],
    )
    const titlePath = [
        'title',
        'author_name',
        'name',
        'text',
        'description',
        'id',
    ].find((path) => paths.has(path))
    const bodyPath = ['summary', 'text', 'description'].find(
        (path) => path !== titlePath && paths.has(path),
    )
    const sourcePath = ['url', 'source_url', 'normalized_url'].find((path) =>
        paths.has(path),
    )
    const sections = [
        titlePath != null ? `# {{${titlePath}}}` : null,
        bodyPath != null ? `{{${bodyPath}}}` : null,
        sourcePath != null ? `[Source]({{${sourcePath}}})` : null,
    ].filter((section): section is string => section != null)

    return sections.length > 0 ? sections.join('\n\n') : '{{id}}'
}
