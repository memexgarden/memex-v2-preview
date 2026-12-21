import { toastManager } from '@/features/core/ui/coss/toast'
import { Logic } from '@app/common/features/core/logic/logic'
import { generateUUID } from '@app/common/utils/generate-uuid'
import {
    DEFAULT_KEY,
    DEFAULT_SPACE_BETWEEN,
    ItemOrderError,
    OrderedItem,
    insertOrderedItemBeforeIndex,
    pushOrderedItem,
    recalculateOrders,
} from '@app/common/utils/item-ordering'
import { DEFAULT_PROMPTS } from '../storage/constants'
import type {
    AIThinkingLevel,
    PromptTemplate,
} from '@app/common/features/prompt-templates/storage/types'
import type { PromptTemplateCollectionId } from '@app/common/features/prompt-templates/storage/types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { AIChatSelectedModel } from '@app/common/features/ai-chat/types'
import { SETTINGS_CONFIG } from '@app/common/features/users/types'
import { AI_CHAT_AUTO_MODEL_ID } from '@app/common/features/ai-chat/constants'
import {
    createProviderRuntimeModelSelectionValue,
    parseProviderRuntimeModelSelectionValue,
} from '@app/common/features/ai-runtime/model-selection'
import type { MemexEditorRef } from '@/features/editor/ui'
import {
    createPromptTemplateContentFromText,
    getPromptTemplateContent,
    getPromptTemplateTextFromContent,
} from '@app/common/features/prompt-templates/utils'

import type {
    Dependencies,
    PromptTemplateDefaults,
    PromptTemplateDraft,
    PromptTemplateDragSession,
    PromptTemplatesLogicIdentityDependencies,
    PromptTemplatesLogicProps,
    PromptTemplatesState,
    SettingsPluginState,
} from './prompt-templates-logic-types'

export type {
    Dependencies,
    PromptTemplateDefaults,
    PromptTemplateDraft,
    PromptTemplatesLogicIdentityDependencies,
    PromptTemplatesLogicProps,
}

const generateTemplateId = () => generateUUID()

export class PromptTemplatesLogic extends Logic<
    PromptTemplatesLogicIdentityDependencies & {
        initialInputs: PromptTemplatesLogicProps
    },
    PromptTemplatesState
> {
    readonly listRef: { current: HTMLDivElement | null } = { current: null }
    readonly templateEditorRef: { current: MemexEditorRef | null } = {
        current: null,
    }
    readonly pickerFooterSearchRef: { current: HTMLDivElement | null } = {
        current: null,
    }
    readonly pickerFooterSearchInputRef: { current: HTMLInputElement | null } =
        { current: null }
    private templateWriteVersion = 0
    private isDraggingTemplates = false
    private dragSession: PromptTemplateDragSession | null = null
    private stopTemplateDragListeners: (() => void) | null = null
    private footerSearchOutsideListener:
        | ((event: PointerEvent) => void)
        | null = null

    constructor(
        deps: PromptTemplatesLogicIdentityDependencies & {
            initialInputs: PromptTemplatesLogicProps
        },
    ) {
        const props = deps.initialInputs
        super({
            deps,
            initialState: {
                templates: [],
                templatesLoadState: 'pristine',
                templatesLoadError: null,
                templatesSyncState: 'pristine',
                templatesSyncError: null,
                saveTemplatesState: 'pristine',
                saveTemplatesError: null,
                saveEditingState: 'pristine',
                saveEditingError: null,
                deleteTemplateState: 'pristine',
                deleteTemplateError: null,
                editingId: null,
                editingAnchor: null,
                addButtonElement: null,
                emojiButtonElement: null,
                draft: null,
                isEmojiPickerOpen: false,
                isSearchOpen: false,
                isTagPickerOpen: false,
                orderedTemplateIds: [],
                templateSearchQuery: '',
                isTemplateSearchVisible: props.showTemplateSearch === true,
                draggingTemplateId: null,
                dragTargetIndex: null,
                dragActiveOffset: 0,
                dragLayout: null,
            },
        })
    }

    protected async onInitialize() {
        const signal = this.signal
        await this.loadTemplates()
        if (!signal.aborted) this.updateFooterSearchOutsideListener()
    }

    protected onInputsChange(previous: PromptTemplatesLogicProps): void {
        if (previous.showPickerFooter !== this.currentInputs.showPickerFooter) {
            this.updateFooterSearchOutsideListener()
        }
        if (
            previous.onDefaultTemplateChange !==
                this.currentInputs.onDefaultTemplateChange &&
            this.state.templatesLoadState === 'success'
        ) {
            this.currentInputs.onDefaultTemplateChange?.(
                this.getDefaultTemplate(this.state),
            )
        }
    }

    protected async onCleanup(): Promise<void> {
        this.stopTemplateDragListeners?.()
        this.removeFooterSearchOutsideListener()
    }

    async createTemplate(
        partial: Partial<PromptTemplate> = {},
    ): Promise<PromptTemplate> {
        const current = this.sortTemplates(this.state.templates)
        const newId = generateTemplateId()
        const orderedItems: OrderedItem[] = current.map((template) => ({
            key: template.orderPos,
            id: template.id,
        }))
        const { create } = pushOrderedItem(orderedItems, newId)
        const newTemplate: PromptTemplate = {
            id: newId,
            collectionId: this.collectionId,
            title: partial.title ?? 'New prompt',
            promptText: partial.promptText ?? '',
            promptContent:
                partial.promptContent ??
                createPromptTemplateContentFromText(partial.promptText ?? ''),
            icon: partial.icon ?? '🧠',
            orderPos: create.key,
            model: partial.model ?? null,
            ...(partial.thinkingLevel != null
                ? { thinkingLevel: partial.thinkingLevel }
                : {}),
            ...(partial.category ? { category: partial.category } : {}),
            ...(partial.isFavorite != null
                ? { isFavorite: partial.isFavorite }
                : {}),
            ...(partial.isReadonly != null
                ? { isReadonly: partial.isReadonly }
                : {}),
        }
        const nextTemplates = [...current, newTemplate]
        if (!(await this.updateTemplateList(nextTemplates))) {
            throw new Error('Could not create prompt template')
        }
        return newTemplate
    }

    async updateTemplate(updated: PromptTemplate): Promise<boolean> {
        const current = this.sortTemplates(this.state.templates)
        const exists = current.find((template) => template.id === updated.id)
        if (!exists) {
            return false
        }
        const nextTemplates = current.map((template) =>
            template.id === updated.id ? updated : template,
        )
        return this.updateTemplateList(nextTemplates)
    }

    async deleteTemplate(templateId: string): Promise<void> {
        if (!this.canWriteTemplates()) return
        const signal = this.signal
        const collectionId = this.collectionId
        const previousTemplates = this.sortTemplates(this.state.templates)
        const target = previousTemplates.find(
            (template) => template.id === templateId,
        )
        if (!target) return
        const nextTemplates = previousTemplates.filter(
            (template) => template.id !== templateId,
        )

        await this.executeTask('deleteTemplate', async () => {
            this.templateWriteVersion += 1
            this.setTemplates(nextTemplates)
            let restoreTemplates = previousTemplates
            let mirrorSyncFailed = false
            try {
                if (this.isDefaultTemplateId(templateId)) {
                    const templatesToSave =
                        this.assignStoredTemplateIds(nextTemplates)
                    if (templatesToSave.length > 0) {
                        const result =
                            await this.deps.bgModules.promptTemplates.savePromptTemplate(
                                templatesToSave,
                                { collectionId },
                            )
                        mirrorSyncFailed = result === 'sync-failed'
                        if (!signal.aborted) this.setTemplates(templatesToSave)
                    } else {
                        const persistedTarget = {
                            ...target,
                            id: generateTemplateId(),
                        }
                        const saveResult =
                            await this.deps.bgModules.promptTemplates.savePromptTemplate(
                                [persistedTarget],
                                { collectionId },
                            )
                        mirrorSyncFailed = saveResult === 'sync-failed'
                        restoreTemplates = [persistedTarget]
                        const deleteResult =
                            await this.deps.bgModules.promptTemplates.deletePromptTemplate(
                                persistedTarget.id,
                                { collectionId },
                            )
                        mirrorSyncFailed = deleteResult === 'sync-failed'
                    }
                } else {
                    const result =
                        await this.deps.bgModules.promptTemplates.deletePromptTemplate(
                            templateId,
                            { collectionId },
                        )
                    mirrorSyncFailed = result === 'sync-failed'
                }
                if (!signal.aborted && this.state.editingId === templateId) {
                    this.closeEditor()
                }
            } catch (error) {
                if (!signal.aborted) {
                    this.setTemplates(restoreTemplates)
                    if (
                        restoreTemplates !== previousTemplates &&
                        this.state.editingId === templateId
                    ) {
                        this.setState({ editingId: restoreTemplates[0].id })
                    }
                }
                this.reportTemplateError({
                    operation: 'delete-template',
                    title: 'Could not delete prompt template',
                    error,
                    signal,
                })
                throw error
            } finally {
                if (!signal.aborted && mirrorSyncFailed)
                    this.showMirrorRefreshError()
            }
        })
    }

    async deleteEditingTemplate(): Promise<void> {
        const { editingId } = this.state
        if (!editingId || !this.isEditingExistingTemplate(this.state)) {
            return
        }
        await this.deleteTemplate(editingId)
    }

    isEditingExistingTemplate(state = this.state): boolean {
        return (
            state.editingId != null &&
            state.templates.some((template) => template.id === state.editingId)
        )
    }

    async reorderTemplate(
        templateId: string,
        toIndex: number,
        attemptedRespace = false,
    ): Promise<void> {
        let templates = this.sortTemplates(this.state.templates)
        if (!templates.some((template) => template.id === templateId)) {
            return
        }
        const boundedIndex = Number.isFinite(toIndex)
            ? Math.max(0, Math.min(toIndex, templates.length - 1))
            : templates.length - 1
        const getOrderPos = (sorted: PromptTemplate[]): number => {
            const orderedItems: OrderedItem[] = sorted
                .filter((template) => template.id !== templateId)
                .map((template) => ({
                    id: template.id,
                    key: template.orderPos,
                }))
            const { create } =
                boundedIndex >= orderedItems.length
                    ? pushOrderedItem(orderedItems, templateId)
                    : insertOrderedItemBeforeIndex(
                          orderedItems,
                          templateId,
                          boundedIndex,
                      )
            return create.key
        }
        let newOrderPos: number
        try {
            newOrderPos = getOrderPos(templates)
        } catch (error) {
            if (!(error instanceof ItemOrderError) || attemptedRespace) {
                throw error
            }
            templates = this.respaceTemplates(templates)
            newOrderPos = getOrderPos(templates)
        }
        const updatedList = templates.map((template) =>
            template.id === templateId
                ? { ...template, orderPos: newOrderPos }
                : template,
        )
        await this.updateTemplateList(updatedList)
    }

    private sortTemplates(templates: PromptTemplate[]) {
        return [...templates].sort((a, b) => a.orderPos - b.orderPos)
    }

    private get collectionId(): PromptTemplateCollectionId {
        return this.currentInputs.promptTemplateCollectionId ?? 'aiChat'
    }

    private async loadTemplates() {
        const signal = this.signal
        await this.executeTask('templatesLoad', async () => {
            try {
                const stored =
                    await this.deps.bgModules.promptTemplates.getPromptTemplates(
                        {
                            collectionId: this.collectionId,
                        },
                    )
                if (signal.aborted) return
                this.setTemplates(
                    stored === null
                        ? this.buildDefaultTemplates()
                        : this.sortTemplates(stored),
                    'success',
                )
                if (stored != null && stored.length > 0) {
                    void this.syncTemplatesFromStorage()
                }
            } catch (error) {
                this.reportTemplateError({
                    operation: 'load-templates',
                    error,
                    signal,
                })
                throw error
            }
        })
    }

    private async syncTemplatesFromStorage() {
        if (!this.canWriteTemplates()) return
        const signal = this.signal
        const writeVersion = this.templateWriteVersion
        await this.executeTask('templatesSync', async () => {
            try {
                const synced =
                    await this.deps.bgModules.promptTemplates.syncPromptTemplates(
                        {
                            collectionId: this.collectionId,
                        },
                    )
                if (
                    signal.aborted ||
                    writeVersion !== this.templateWriteVersion
                ) {
                    return
                }
                this.setTemplates(this.sortTemplates(synced), 'success')
            } catch (error) {
                this.reportTemplateError({
                    operation: 'sync-templates',
                    title: 'Could not refresh prompt templates',
                    error,
                    signal,
                })
                throw error
            }
        })
    }

    private buildDefaultTemplates(): PromptTemplate[] {
        const defaultPrompts =
            this.currentInputs.promptTemplateDefaults ?? DEFAULT_PROMPTS

        return defaultPrompts.map((entry, index) => ({
            id: `default-${index + 1}`,
            collectionId: this.collectionId,
            title: entry.title,
            promptText: entry.promptText,
            promptContent: entry.promptContent,
            icon: entry.icon,
            orderPos: DEFAULT_KEY + index * DEFAULT_SPACE_BETWEEN,
            model: entry.model,
            ...(entry.thinkingLevel != null
                ? { thinkingLevel: entry.thinkingLevel }
                : {}),
            ...(entry.category ? { category: entry.category } : {}),
            ...(entry.isFavorite != null
                ? { isFavorite: entry.isFavorite }
                : {}),
            ...(entry.isReadonly != null
                ? { isReadonly: entry.isReadonly }
                : {}),
        }))
    }

    private isDefaultTemplateId(id: string): boolean {
        return id.startsWith('default-')
    }

    private assignStoredTemplateIds(templates: PromptTemplate[]) {
        return templates.map((template) =>
            this.isDefaultTemplateId(template.id)
                ? { ...template, id: generateTemplateId() }
                : template,
        )
    }

    private canWriteTemplates(): boolean {
        return (
            !this.signal.aborted &&
            this.state.templatesLoadState === 'success' &&
            this.state.saveTemplatesState !== 'running' &&
            this.state.deleteTemplateState !== 'running'
        )
    }

    private async updateTemplateList(
        templates: PromptTemplate[],
    ): Promise<boolean> {
        if (!this.canWriteTemplates()) return false
        const signal = this.signal
        const previousTemplates = this.state.templates
        const templatesToSave = this.assignStoredTemplateIds(
            this.sortTemplates(templates),
        )
        let saved = false
        await this.executeTask('saveTemplates', async () => {
            this.templateWriteVersion += 1
            this.setTemplates(templatesToSave)
            try {
                const result =
                    await this.deps.bgModules.promptTemplates.savePromptTemplate(
                        templatesToSave,
                        { collectionId: this.collectionId },
                    )
                saved = true
                if (!signal.aborted && result === 'sync-failed') {
                    this.showMirrorRefreshError()
                }
            } catch (error) {
                if (!signal.aborted) this.setTemplates(previousTemplates)
                this.reportTemplateError({
                    operation: 'save-templates',
                    title: 'Could not save prompt templates',
                    error,
                    signal,
                })
                throw error
            }
        })
        return saved
    }

    private showMirrorRefreshError(): void {
        toastManager.add({
            type: 'error',
            title: 'Change saved. Could not refresh the local prompt templates.',
        })
    }

    private reportTemplateError(params: {
        operation: string
        title?: string
        error: unknown
        signal: AbortSignal
    }): void {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error: params.error,
            options: {
                context: `prompt-templates:${params.operation}`,
                errorClass: 'yellow',
            },
        })
        if (!params.signal.aborted && params.title) {
            toastManager.add({ type: 'error', title: params.title })
        }
    }

    private setTemplates(
        templates: PromptTemplate[],
        templatesLoadState?: TaskState,
    ) {
        if (this.signal.aborted) return
        this.setState({
            templates,
            ...(templatesLoadState ? { templatesLoadState } : {}),
            ...(!this.isDraggingTemplates
                ? {
                      orderedTemplateIds: templates.map(
                          (template) => template.id,
                      ),
                  }
                : {}),
        })
        if (templatesLoadState === 'success') {
            this.currentInputs.onDefaultTemplateChange?.(templates[0] ?? null)
        }
    }

    private respaceTemplates(sorted: PromptTemplate[]): PromptTemplate[] {
        const recalculated = recalculateOrders(
            sorted.map((template) => ({
                ...template,
                order: template.orderPos,
            })),
        )
        return recalculated.map(({ order, ...rest }) => ({
            ...rest,
            orderPos: order,
        }))
    }

    openEditor(template: PromptTemplate, target: HTMLElement | null) {
        this.setState({
            editingId: template.id,
            editingAnchor: target,
            draft: {
                title: template.title,
                promptContent: getPromptTemplateContent(template),
                icon: template.icon,
                model: template.model,
                thinkingLevel: template.thinkingLevel ?? null,
            },
        })
    }

    closeEditor() {
        this.setState({
            editingId: null,
            editingAnchor: null,
            draft: null,
            isEmojiPickerOpen: false,
        })
    }

    updateDraft(updates: Partial<PromptTemplateDraft>) {
        if (!this.state.draft) {
            return
        }
        this.setState({
            draft: {
                ...this.state.draft,
                ...updates,
            },
        })
    }

    async saveEditingTemplate() {
        const { editingId, draft } = this.state
        if (!editingId || !draft || !this.canWriteTemplates()) return
        const signal = this.signal

        await this.executeTask('saveEditing', async () => {
            const template = this.state.templates.find(
                (t) => t.id === editingId,
            )
            const changes = {
                title: draft.title,
                promptText: getPromptTemplateTextFromContent(
                    draft.promptContent,
                ),
                promptContent: draft.promptContent,
                icon: draft.icon,
                model: draft.model,
            }
            if (template) {
                const saved = await this.updateTemplate({
                    ...template,
                    ...changes,
                    thinkingLevel: draft.thinkingLevel ?? undefined,
                })
                if (!saved) throw new Error('Could not save prompt template')
            } else {
                await this.createTemplate({
                    ...changes,
                    thinkingLevel: draft.thinkingLevel,
                })
            }
            if (!signal.aborted && this.state.editingId === editingId) {
                this.closeEditor()
            }
        })
    }

    async toggleTemplateFavorite(templateId: string): Promise<void> {
        const template = this.state.templates.find((t) => t.id === templateId)
        if (!template) {
            return
        }

        await this.updateTemplate({
            ...template,
            isFavorite: template.isFavorite !== true,
        })
    }

    async addTemplateAndOpenEditor(
        defaultAnchor: HTMLElement | null,
    ): Promise<void> {
        if (!this.canWriteTemplates()) return
        this.setState({
            editingId: generateTemplateId(),
            editingAnchor: defaultAnchor,
            draft: {
                title: 'New prompt',
                promptContent: createPromptTemplateContentFromText(''),
                icon: '🧠',
                model: null,
                thinkingLevel: null,
            },
        })
    }

    moveTemplate(templateId: string, direction: 'up' | 'down'): Promise<void> {
        const sorted = this.sortTemplates(this.state.templates)
        const index = sorted.findIndex((t) => t.id === templateId)
        if (index === -1) {
            return Promise.resolve()
        }
        const targetIndex =
            direction === 'up'
                ? Math.max(0, index - 1)
                : Math.min(sorted.length - 1, index + 1)
        return this.reorderTemplate(templateId, targetIndex)
    }

    getEditingTemplate(state = this.state): PromptTemplate | null {
        const { editingId, templates, draft } = state
        if (!editingId) {
            return null
        }
        const template = templates.find((t) => t.id === editingId)
        if (template) {
            return template
        }
        if (!draft) {
            return null
        }
        return {
            id: editingId,
            title: draft.title,
            promptText: getPromptTemplateTextFromContent(draft.promptContent),
            promptContent: draft.promptContent,
            icon: draft.icon,
            orderPos: 0,
            model: draft.model,
            ...(draft.thinkingLevel != null
                ? { thinkingLevel: draft.thinkingLevel }
                : {}),
        }
    }

    openEmojiPicker() {
        this.setState({ isEmojiPickerOpen: true })
    }

    closeEmojiPicker() {
        this.setState({ isEmojiPickerOpen: false })
    }

    getOrderedTemplates(
        state: Readonly<PromptTemplatesState>,
    ): PromptTemplate[] {
        const templatesById = new Map(
            state.templates.map((template) => [template.id, template]),
        )
        return state.orderedTemplateIds.flatMap((templateId) => {
            const template = templatesById.get(templateId)
            return template ? [template] : []
        })
    }

    getFilteredTemplates(
        state: Readonly<PromptTemplatesState>,
    ): PromptTemplate[] {
        const orderedTemplates = this.getOrderedTemplates(state)
        const normalizedQuery = state.templateSearchQuery.trim().toLowerCase()
        if (!normalizedQuery) {
            return orderedTemplates
        }
        return orderedTemplates.filter((template) =>
            [template.title, template.category, template.promptText]
                .filter(Boolean)
                .join(' ')
                .toLowerCase()
                .includes(normalizedQuery),
        )
    }

    getGroupedTemplates(
        pickerMode: boolean,
        filteredTemplates = this.getFilteredTemplates(this.state),
    ): Array<{
        title: string
        templates: PromptTemplate[]
    }> {
        if (!pickerMode) {
            return [{ title: '', templates: filteredTemplates }]
        }
        const favoriteTemplates = filteredTemplates.filter(
            (template) => template.isFavorite === true,
        )
        const groupedByCategory = new Map<string, PromptTemplate[]>()
        for (const template of filteredTemplates) {
            if (template.isFavorite === true) {
                continue
            }
            const category = template.category?.trim() || 'General'
            groupedByCategory.set(category, [
                ...(groupedByCategory.get(category) ?? []),
                template,
            ])
        }
        return [
            ...(favoriteTemplates.length > 0
                ? [{ title: 'Favorites', templates: favoriteTemplates }]
                : []),
            ...[...groupedByCategory.entries()].map(([title, templates]) => ({
                title,
                templates,
            })),
        ]
    }

    getDefaultTemplate(
        state: Readonly<PromptTemplatesState>,
    ): PromptTemplate | null {
        return this.getOrderedTemplates(state)[0] ?? null
    }

    getEditorId(state: Readonly<PromptTemplatesState>): string {
        const editingTemplate = this.getEditingTemplate(state)
        return editingTemplate
            ? `prompt-template-${editingTemplate.id}`
            : 'prompt-template-editor'
    }

    getPromptTemplateDefaultThinkingLevel(
        settingsState: Readonly<SettingsPluginState>,
    ): AIThinkingLevel {
        const storedAIChatConfig =
            settingsState.settings?.aiChat?.config ??
            SETTINGS_CONFIG.aiChat.config
        return {
            ...SETTINGS_CONFIG.aiChat.config.default_thinking_levels,
            ...storedAIChatConfig.default_thinking_levels,
        }.chat
    }

    /**
     * The draft model as a picker value. Templates saved before the model
     * picker listed provider models keep a bare OpenRouter model ID.
     */
    getDraftModelSelectionValue(state: Readonly<PromptTemplatesState>): string {
        const modelId = state.draft?.model?.id
        if (!modelId) return AI_CHAT_AUTO_MODEL_ID
        return parseProviderRuntimeModelSelectionValue(modelId)
            ? modelId
            : createProviderRuntimeModelSelectionValue('openrouter', modelId)
    }

    setAddButtonElement = (addButtonElement: HTMLDivElement | null) =>
        this.setState({ addButtonElement })

    setEmojiButtonElement = (emojiButtonElement: HTMLButtonElement | null) =>
        this.setState({ emojiButtonElement })

    setTemplateSearchQuery = (templateSearchQuery: string) => {
        this.setState({ templateSearchQuery })
        this.updateFooterSearchOutsideListener()
    }

    setTemplateSearchVisible = (isTemplateSearchVisible: boolean) => {
        this.setState({ isTemplateSearchVisible })
        if (isTemplateSearchVisible && this.currentInputs.showPickerFooter) {
            requestAnimationFrame(() =>
                this.pickerFooterSearchInputRef.current?.focus(),
            )
        }
        this.updateFooterSearchOutsideListener()
    }

    toggleTemplateSearchVisible = () => {
        this.setTemplateSearchVisible(!this.state.isTemplateSearchVisible)
    }

    setSearchOpen = (isSearchOpen: boolean) => this.setState({ isSearchOpen })
    setTagPickerOpen = (isTagPickerOpen: boolean) =>
        this.setState({ isTagPickerOpen })

    addMention = (contentId: string, tagId?: string) =>
        this.templateEditorRef.current?.addMention({ contentId, tagId })

    getTemplateRowOffset = (
        templateId: string,
        state: Readonly<PromptTemplatesState>,
    ): number => {
        const { dragLayout, dragTargetIndex: targetIndex } = state
        if (!dragLayout || targetIndex == null) return 0
        if (templateId === state.draggingTemplateId)
            return state.dragActiveOffset
        const { ids, originalIndex, rowDisplacement } = dragLayout
        const index = ids.indexOf(templateId)
        if (index === -1) return 0
        if (
            originalIndex < targetIndex &&
            index > originalIndex &&
            index <= targetIndex
        ) {
            return -rowDisplacement
        }
        if (
            originalIndex > targetIndex &&
            index >= targetIndex &&
            index < originalIndex
        ) {
            return rowDisplacement
        }
        return 0
    }

    handleTemplateDragStart = (params: {
        templateId: string
        event: {
            clientY: number
            preventDefault: () => void
            stopPropagation: () => void
        }
        visibleTemplates: PromptTemplate[]
    }) => {
        const { templateId, event, visibleTemplates } = params
        const listElement = this.listRef.current
        if (
            !listElement ||
            !this.canWriteTemplates() ||
            visibleTemplates.length < 2
        )
            return
        const visibleIds = new Set(
            visibleTemplates.map((template) => template.id),
        )
        const rows = Array.from(
            listElement.querySelectorAll<HTMLElement>('[data-template-id]'),
        ).flatMap((rowElement) => {
            const id = rowElement.dataset.templateId
            if (!id || !visibleIds.has(id)) return []
            const rect = rowElement.getBoundingClientRect()
            return [
                {
                    id,
                    centerY: rect.top + rect.height / 2,
                    height: rect.height,
                },
            ]
        })
        const originalIndex = rows.findIndex((row) => row.id === templateId)
        const draggedRow = rows[originalIndex]
        if (!draggedRow) return
        const rowGap = Number.parseFloat(
            window.getComputedStyle(listElement).rowGap,
        )
        this.stopTemplateDragListeners?.()
        this.dragSession = {
            templateId,
            startY: event.clientY,
            originalIndex,
            targetIndex: originalIndex,
            rows,
        }
        this.isDraggingTemplates = true
        this.setState({
            draggingTemplateId: templateId,
            dragTargetIndex: originalIndex,
            dragActiveOffset: 0,
            dragLayout: {
                ids: rows.map((row) => row.id),
                originalIndex,
                rowDisplacement:
                    draggedRow.height + (Number.isFinite(rowGap) ? rowGap : 0),
            },
        })
        event.preventDefault()
        event.stopPropagation()
        const handlePointerMove = (pointerEvent: PointerEvent) => {
            const session = this.dragSession
            if (!session) return
            if (pointerEvent.cancelable) pointerEvent.preventDefault()
            const nextTargetIndex = session.rows.filter(
                (row) =>
                    row.id !== session.templateId &&
                    pointerEvent.clientY > row.centerY,
            ).length
            const targetIndex = Math.max(
                0,
                Math.min(session.rows.length - 1, nextTargetIndex),
            )
            session.targetIndex = targetIndex
            this.setState({
                dragActiveOffset: pointerEvent.clientY - session.startY,
                ...(this.state.dragTargetIndex === targetIndex
                    ? {}
                    : { dragTargetIndex: targetIndex }),
            })
        }
        const handlePointerUp = () => this.finishTemplateDrag(true)
        const handlePointerCancel = () => this.finishTemplateDrag(false)
        window.addEventListener('pointermove', handlePointerMove)
        window.addEventListener('pointerup', handlePointerUp, { once: true })
        window.addEventListener('pointercancel', handlePointerCancel, {
            once: true,
        })
        this.stopTemplateDragListeners = () => {
            window.removeEventListener('pointermove', handlePointerMove)
            window.removeEventListener('pointerup', handlePointerUp)
            window.removeEventListener('pointercancel', handlePointerCancel)
        }
    }

    private finishTemplateDrag(shouldCommit: boolean) {
        this.stopTemplateDragListeners?.()
        this.stopTemplateDragListeners = null
        const session = this.dragSession
        this.dragSession = null
        this.isDraggingTemplates = false
        this.setState({
            draggingTemplateId: null,
            dragTargetIndex: null,
            dragActiveOffset: 0,
            dragLayout: null,
        })
        if (
            !session ||
            !shouldCommit ||
            session.targetIndex === session.originalIndex
        )
            return
        const targetId = session.rows[session.targetIndex]?.id
        const fullIndex = this.sortTemplates(this.state.templates).findIndex(
            (template) => template.id === targetId,
        )
        if (fullIndex === -1) return
        const signal = this.signal
        void this.reorderTemplate(session.templateId, fullIndex).catch(
            (error) => {
                this.reportTemplateError({
                    operation: 'reorder-templates',
                    title: 'Could not reorder prompt templates',
                    error,
                    signal,
                })
            },
        )
    }

    /** The "Chat model" row stores no model, as the old Auto option did. */
    updateDraftModel = (
        value: string,
        model: AIChatSelectedModel | undefined,
    ) =>
        this.updateDraft({
            model:
                value === AI_CHAT_AUTO_MODEL_ID
                    ? null
                    : { id: value, name: model?.name?.trim() || value },
        })

    updateDraftThinkingLevel = (value: AIThinkingLevel) =>
        this.updateDraft({
            thinkingLevel:
                value ===
                this.getPromptTemplateDefaultThinkingLevel(
                    this.deps.globalLogic.plugins.settings.state,
                )
                    ? null
                    : value,
        })

    private updateFooterSearchOutsideListener() {
        this.removeFooterSearchOutsideListener()
        if (
            !this.currentInputs.showPickerFooter ||
            !this.state.isTemplateSearchVisible ||
            this.state.templateSearchQuery.trim()
        )
            return
        this.footerSearchOutsideListener = (event) => {
            const searchElement = this.pickerFooterSearchRef.current
            const target = event.target
            if (
                searchElement == null ||
                !(target instanceof Node) ||
                searchElement.contains(target)
            )
                return
            this.setTemplateSearchVisible(false)
        }
        document.addEventListener(
            'pointerdown',
            this.footerSearchOutsideListener,
        )
    }

    private removeFooterSearchOutsideListener() {
        if (this.footerSearchOutsideListener)
            document.removeEventListener(
                'pointerdown',
                this.footerSearchOutsideListener,
            )
        this.footerSearchOutsideListener = null
    }
}
