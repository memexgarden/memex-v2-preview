import { Effect } from 'effect'
import { Logic } from '@app/common/features/core/logic/logic'
import { runTask } from '@app/common/features/core/logic/logic-task'
import { ConfirmationDialogLogic } from '@/features/core/ui/components/confirmation-dialog/logic'
import { LatestRequest } from '@/features/cancellation'
import type {
    AutoTaggingRuleEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { AutoTaggingConditionExpression } from '@app/common/features/auto-tagging/types'
import { collectAutoTaggingAiPrompts } from '@/features/auto-tagging/primary-prompt'
import type { AiProviderConnectionSummary } from '@app/common/features/ai-runtime'
import { parseProviderRuntimeModelSelectionValue } from '@app/common/features/ai-runtime/model-selection'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { getAutoTaggingRules } from '../utils/get-auto-tagging-rules'
import {
    collectRuleConditions,
    findIncompleteRuleCondition,
    type RuleConditionKind,
    type RuleExpression,
} from '@/features/core/ui/components/rules-designer/expression'
import { rulesToAutoTagging } from './rule-expression-conversion'
import {
    getCreatingRuleState,
    getEditingRuleState,
    getEditSnapshot,
    getInitialAutoTaggingManagerLogicState,
    type AutoTaggingManagerDependencies,
    type AutoTaggingManagerState,
    type AutoTaggingSaveMenuItem,
} from './auto-tagging-manager-state'
import {
    AUTO_TAGGING_RULE_KINDS,
    doesRuleUseAi,
    filterSelectableTags,
    formatItemCount,
    getCurrentAiPromptCharacterCount,
    getExistingAddTagIds,
    getTotalAiPromptCharacterCount,
    MISSING_TAG_ENABLE_MESSAGE,
    normalizeErrorMessage,
    upsertLocalTag,
} from './auto-tagging-manager-helpers'
import { FolderIcon, HeartIcon } from '@/features/icons'

export { AUTO_TAGGING_RULE_KINDS, getExistingAddTagIds }
export type {
    AutoTaggingManagerDependencies,
    AutoTaggingManagerState,
    AutoTaggingSaveMenuItem,
}

type GlobalUILogic = ExtUIContextType['globalLogic']
type AutoTaggingPluginState = GlobalUILogic['plugins']['autoTagging']['state']

export class AutoTaggingManagerLogic extends Logic<
    Pick<
        AutoTaggingManagerDependencies,
        'browserWindow' | 'services' | 'globalLogic' | 'bgModules' | 'storage'
    > & {
        initialInputs: Omit<
            AutoTaggingManagerDependencies,
            | 'browserWindow'
            | 'services'
            | 'globalLogic'
            | 'bgModules'
            | 'storage'
        >
    },
    AutoTaggingManagerState,
    never,
    { confirmation: ConfirmationDialogLogic }
> {
    private ready = false
    private loadRequest = new LatestRequest(this.signal)
    private scanCountRequest = new LatestRequest(this.signal)
    private modelPreferenceRequest = new LatestRequest(this.signal)
    constructor(
        deps: Pick<
            AutoTaggingManagerDependencies,
            | 'browserWindow'
            | 'services'
            | 'globalLogic'
            | 'bgModules'
            | 'storage'
        > & {
            initialInputs: Omit<
                AutoTaggingManagerDependencies,
                | 'browserWindow'
                | 'services'
                | 'globalLogic'
                | 'bgModules'
                | 'storage'
            >
        },
    ) {
        const props = deps.initialInputs
        super({
            deps,
            plugins: { confirmation: () => new ConfirmationDialogLogic({}) },
            initialState: getInitialAutoTaggingManagerLogicState(deps, props),
        })
    }

    protected async onInitialize(): Promise<void> {
        this.loadRequest = new LatestRequest(this.signal)
        this.scanCountRequest = new LatestRequest(this.signal)
        this.modelPreferenceRequest = new LatestRequest(this.signal)
        this.ready = true
        await this.openManager()
    }

    private async openManager(): Promise<void> {
        if (this.currentInputs.isOpen === false) {
            return
        }
        // The model picker needs the live AI provider connections and their
        // model lists, which the dashboard no longer loads at boot.
        void this.loadProviderRuntimeModels()
        if (
            this.currentInputs.initialCreateRule &&
            !this.currentInputs.initialRuleId
        ) {
            this.startCreatingRule(this.currentInputs.initialAddTagId)
        }
        await this.load()
    }

    protected onInputsChange(
        previous: Readonly<typeof this.currentInputs>,
    ): void {
        if (
            this.ready &&
            this.currentInputs.isOpen === true &&
            (previous.isOpen !== true ||
                previous.initialRuleId !== this.currentInputs.initialRuleId ||
                previous.initialAddTagId !==
                    this.currentInputs.initialAddTagId ||
                previous.initialCreateRule !==
                    this.currentInputs.initialCreateRule)
        ) {
            void this.openManager()
        }
    }

    get rules(): AutoTaggingRuleEntity[] {
        return this.deps.globalLogic.plugins.autoTagging.rules
    }

    getRules(
        rulesById: AutoTaggingPluginState['rulesById'],
    ): AutoTaggingRuleEntity[] {
        return getAutoTaggingRules({ rulesById })
    }

    getSaveMenuReference(
        referenceRect: DOMRect | null,
    ): { getBoundingClientRect: () => DOMRect } | null {
        return referenceRect
            ? { getBoundingClientRect: () => referenceRect }
            : null
    }

    get currentAiPromptCharacterCount(): number {
        return getCurrentAiPromptCharacterCount(this.state.rulesExpression)
    }

    get totalAiPromptCharacterCount(): number {
        return getTotalAiPromptCharacterCount(
            this.rules,
            this.state.editingRuleId,
            this.state.rulesExpression,
        )
    }

    /** Whether the draft rule has an AI prompt, which costs AI tokens per item. */
    ruleUsesAi(state: Readonly<AutoTaggingManagerState>): boolean {
        return doesRuleUseAi(state.rulesExpression)
    }

    getSaveMenuItems(
        state: Readonly<AutoTaggingManagerState>,
    ): AutoTaggingSaveMenuItem[] {
        return [
            {
                id: 'future-saves',
                label: 'Only future saves',
                icon: HeartIcon,
                onClick: () => void this.saveCurrentRuleAndCloseMenu(),
            },
            {
                id: 'full-library',
                label: 'Apply to full library',
                icon: FolderIcon,
                disabled:
                    state.fullLibraryScanCountState !== 'ready' ||
                    state.fullLibraryScanCount === 0,
                onClick: this.applyToFullLibrary,
            },
        ]
    }

    getFullLibraryScanLabel(state: Readonly<AutoTaggingManagerState>): string {
        return `Scans ${formatItemCount(state.fullLibraryScanCount ?? 0)}`
    }

    getAiBackfillConfirmTitle(
        state: Readonly<AutoTaggingManagerState>,
    ): string {
        return `This will analyse ${formatItemCount(state.fullLibraryScanCount ?? 0)}`
    }

    async load(): Promise<void> {
        const signal = this.loadRequest.start()
        if (signal.aborted) return
        this.setState({
            loadState: 'running',
            loadError: null,
            errorMessage: null,
        })
        const outcome = await runTask({
            name: 'load',
            signal,
            deps: this.deps,
            task: () => this.loadEffect(signal),
        })
        if (
            outcome.kind === 'defect' &&
            !signal.aborted &&
            this.state.loadState === 'running'
        ) {
            this.setState({
                loadState: 'error',
                loadError: outcome.message,
                errorMessage: outcome.message,
            })
        }
    }

    private loadEffect(signal: AbortSignal): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const [tagsResult, rules] = yield* Effect.all(
                [
                    Effect.tryPromise({
                        try: () =>
                            this.deps.globalLogic.plugins.tags.loadAllTagsIntoCache(),
                        catch: (error) => error,
                    }),
                    // Forced: deleting a tag elsewhere changes the rules that add it.
                    Effect.tryPromise({
                        try: () =>
                            this.deps.globalLogic.plugins.autoTagging.loadRulesIntoCache(
                                {
                                    force: true,
                                },
                            ),
                        catch: (error) => error,
                    }),
                ],
                { concurrency: 'unbounded' },
            )
            if (signal.aborted) return
            const tags =
                tagsResult ??
                Object.values(
                    this.deps.globalLogic.plugins.tags.state.tagEntities,
                )
            this.setState({ tags: filterSelectableTags(tags) })
            const initialRule = this.currentInputs.initialRuleId
                ? rules.find(
                      (candidate) =>
                          candidate.id === this.currentInputs.initialRuleId,
                  )
                : undefined
            if (initialRule) {
                this.editRule(initialRule.id)
            } else if (this.currentInputs.initialAddTagId) {
                this.startCreatingRule(this.currentInputs.initialAddTagId)
            }
            if (!signal.aborted && this.state.loadState === 'running') {
                this.setState({ loadState: 'success' })
            }
        }).pipe(
            Effect.tapError((error) =>
                Effect.sync(() => {
                    if (signal.aborted) return
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'Auto-tagging manager load failed',
                            errorClass: 'red',
                        },
                    })
                    const message = normalizeErrorMessage(error)
                    this.setState({
                        loadState: 'error',
                        loadError: message,
                        errorMessage: message,
                    })
                }),
            ),
        )
    }

    private setDraftFromRule(rule: AutoTaggingRuleEntity): void {
        this.setState(getEditingRuleState(this.state, rule))
    }

    openBackfillQueue = () => {
        this.setState({ isBackfillQueueOpen: true })
    }

    closeBackfillQueue = () => {
        this.setState({ isBackfillQueueOpen: false })
    }

    isEditorDirty = (): boolean =>
        this.state.mode === 'edit' &&
        this.state.editSnapshot != null &&
        getEditSnapshot(this.state) !== this.state.editSnapshot

    /**
     * Closes at once when nothing changed; otherwise asks over the editor
     * and returns false, closing only after a confirmed discard.
     */
    requestClose = (): boolean => {
        if (!this.isEditorDirty()) return true
        void this.confirmDiscard(() => this.currentInputs.onClose())
        return false
    }

    close = (): void => {
        if (this.requestClose()) this.currentInputs.onClose()
    }

    goBack = (): void => {
        if (!this.isEditorDirty()) {
            this.showList()
            return
        }
        void this.confirmDiscard(this.showList)
    }

    private confirmDiscard = async (discard: () => void): Promise<void> => {
        const confirmed = await this.plugins.confirmation.request({
            title: 'Discard unsaved edits?',
            description: 'Your changes to this rule will be lost.',
            confirmLabel: 'Discard',
        })
        if (confirmed) discard()
    }

    showList = () => {
        if (this.currentInputs.inline) {
            this.currentInputs.onClose()
            return
        }
        this.setState({
            mode: 'list',
            editingRuleId: null,
            isCreatingRule: false,
            errorMessage: null,
            saveState: 'pristine',
            saveError: null,
            saveMenuReferenceRect: null,
        })
    }

    startCreatingRule = (initialAddTagId?: string | null) => {
        this.setState(getCreatingRuleState(this.state, initialAddTagId))
    }

    /** Optimistic: flips the switch first, then saves; reverts on failure. */
    setRuleEnabled = async (ruleId: string, enabled: boolean) => {
        // The database refuses it too: a rule without a tag stays off.
        if (
            enabled &&
            this.rules.find((rule) => rule.id === ruleId)?.missing_tag
        ) {
            this.setState({ errorMessage: MISSING_TAG_ENABLE_MESSAGE })
            return
        }
        this.setState({
            enabledOverrides: {
                ...this.state.enabledOverrides,
                [ruleId]: enabled,
            },
            errorMessage: null,
        })
        try {
            await this.deps.globalLogic.plugins.autoTagging.updateRule(ruleId, {
                enabled,
            })
        } catch (error) {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'Auto-tagging rule enable toggle failed',
                    errorClass: 'red',
                },
            })
            const { [ruleId]: _reverted, ...enabledOverrides } =
                this.state.enabledOverrides
            this.setState({
                enabledOverrides,
                errorMessage: `Could not ${enabled ? 'enable' : 'disable'} the rule: ${normalizeErrorMessage(error)}`,
            })
        }
    }

    editRule = (ruleId: string) => {
        const rule = this.rules.find((candidate) => candidate.id === ruleId)
        if (rule) {
            this.setDraftFromRule(rule)
        }
    }

    setEnabled = (enabled: boolean) => this.setState({ enabled })
    setRulesExpression = (rulesExpression: RuleExpression | null) =>
        this.setState({ rulesExpression })

    setRulesTextError = (rulesTextError: string | null) =>
        this.setState({ rulesTextError })

    /** Blocks AI prompts when provider connections load successfully and none is connected. */
    canUseRuleKind = (kind: RuleConditionKind): boolean => {
        if (kind !== 'ai') return true
        const settingsState = this.deps.globalLogic.plugins.settings.state
        const hasConnectedAIProvider =
            settingsState.settings?.aiChat.config.aiProviderConnections.some(
                (connection: AiProviderConnectionSummary) =>
                    connection.status === 'connected',
            ) === true

        if (
            settingsState.aiProviderConnectionsLoadState === 'success' &&
            !hasConnectedAIProvider
        ) {
            this.deps.globalLogic.showFullScreenOverlay(
                'ai-provider-connection-required',
                {
                    title: 'Connect your AI subscription to use auto-tagging',
                    subtitle:
                        'Pick one of the AI subscriptions we support, then add your AI prompt rule.',
                },
                'document-body',
                false,
                true,
                true,
            )
            return false
        }
        return true
    }

    toggleAddTag = (tagId: string) => {
        const selected = new Set(this.state.addTagIds)
        if (selected.has(tagId)) {
            selected.delete(tagId)
        } else {
            selected.add(tagId)
        }
        this.setState({ addTagIds: [...selected] })
    }

    selectAddTag = (tag: TagEntity) => {
        this.setState({ tags: upsertLocalTag(this.state.tags, tag) })
        this.toggleAddTag(tag.id)
    }

    private buildFullConditionExpression(): AutoTaggingConditionExpression | null {
        return rulesToAutoTagging(this.state.rulesExpression)
    }

    openSaveMenu = (referenceRect: DOMRect): void => {
        this.setState({ saveMenuReferenceRect: referenceRect })
        void this.countFullLibraryScanItems()
    }

    openSaveMenuFromButton = (event: { currentTarget: HTMLElement }): void => {
        this.openSaveMenu(event.currentTarget.getBoundingClientRect())
    }

    closeSaveMenu = (): void => {
        this.setState({ saveMenuReferenceRect: null })
    }

    /**
     * Counts the library items a full library backfill scans. The draft rule
     * is not estimated: the backfill decides per item what it tags.
     */
    private async countFullLibraryScanItems(): Promise<void> {
        const signal = this.scanCountRequest.start()
        if (signal.aborted) return
        this.setState({
            fullLibraryScanCount: null,
            fullLibraryScanCountState: 'loading',
        })
        await runTask({
            name: 'countFullLibraryScanItems',
            signal,
            deps: this.deps,
            task: () => this.countFullLibraryScanItemsEffect(signal),
        })
    }

    private countFullLibraryScanItemsEffect(
        signal: AbortSignal,
    ): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const { eligibleCount } = yield* Effect.tryPromise({
                try: () =>
                    this.deps.bgModules.pageInteractions.getAutoTaggingBackfillEstimate(
                        { target: { type: 'library' } },
                    ),
                catch: (error) => error,
            })
            if (signal.aborted) return
            this.setState({
                fullLibraryScanCount: eligibleCount,
                fullLibraryScanCountState: 'ready',
            })
        }).pipe(
            Effect.tapError((error) =>
                Effect.sync(() => {
                    if (signal.aborted) return
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context:
                                'Auto-tagging full library scan count failed',
                            errorClass: 'red',
                        },
                    })
                    this.setState({
                        fullLibraryScanCountState: 'error',
                        errorMessage: `Could not count the library items: ${normalizeErrorMessage(error)}`,
                    })
                }),
            ),
        )
    }

    /**
     * Applies the rule to the full library at once, or first asks when its AI
     * prompt would analyse each matching item.
     */
    applyToFullLibrary = (): void => {
        this.closeSaveMenu()
        if (!this.ruleUsesAi(this.state)) {
            void this.saveAndEnqueueFullLibraryBackfill()
            return
        }
        this.setState({
            isAiBackfillConfirmOpen: true,
            modelPreferenceError: null,
        })
        void this.loadProviderRuntimeModels()
        void this.loadAutoTaggingModelPreference()
    }

    cancelAiBackfill = (): void => {
        this.setState({
            isAiBackfillConfirmOpen: false,
            isModelSelectOpen: false,
        })
    }

    setModelSelectElement = (element: HTMLButtonElement | null): void => {
        if (this.state.modelSelectElement === element) return
        this.setState({ modelSelectElement: element })
    }

    closeModelSelect = (): void => {
        this.setState({ isModelSelectOpen: false })
    }

    /** Opening goes through this Logic; closing goes to the select's overlay, which may refuse it. */
    handleModelSelectOpenChange = <Details>(
        open: boolean,
        details: Details,
        overlay: { onOpenChange(open: boolean, details: Details): void },
    ): void => {
        if (open) this.setState({ isModelSelectOpen: true })
        else overlay.onOpenChange(open, details)
    }

    confirmAiBackfill = (): void => {
        void this.saveAndEnqueueFullLibraryBackfill()
    }

    private async saveAndEnqueueFullLibraryBackfill(): Promise<void> {
        await this.executeTask('fullLibraryApply', async () => {
            const ruleId = await this.saveCurrentRule()
            if (!ruleId) {
                // The save showed its own error at the top of the overlay.
                this.setState({
                    isAiBackfillConfirmOpen: false,
                    isModelSelectOpen: false,
                })
                return
            }
            try {
                await this.deps.bgModules.pageInteractions.enqueueAutoTaggingBackfill(
                    { rule_id: ruleId, target: { type: 'library' } },
                )
                this.setState({
                    isAiBackfillConfirmOpen: false,
                    isModelSelectOpen: false,
                    isBackfillQueueOpen: true,
                })
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'Auto-tagging full library backfill failed',
                        errorClass: 'red',
                    },
                })
                this.setState({
                    isAiBackfillConfirmOpen: false,
                    isModelSelectOpen: false,
                    errorMessage: `Saved the rule, but could not apply it to your library: ${normalizeErrorMessage(error)}`,
                })
                throw error
            }
        })
    }

    /** Loads the connections and the model lists that are not cached yet. */
    private async loadProviderRuntimeModels(): Promise<void> {
        const settings = this.deps.globalLogic.plugins.settings
        try {
            await settings.refreshDeferredSettings()
            if (this.signal.aborted) return
            // The settings plugin reports a failed list to the error system.
            await settings.loadMissingProviderRuntimeModels()
        } catch (error) {
            if (this.signal.aborted) return
            this.setState({
                modelPreferenceError: `Could not load the available models: ${normalizeErrorMessage(error)}`,
            })
        }
    }

    private async loadAutoTaggingModelPreference(): Promise<void> {
        if (this.state.modelPreferenceState === 'running') return
        const signal = this.modelPreferenceRequest.start()
        try {
            const preference =
                await this.deps.bgModules.aiExecutions.getTaskPreference(
                    'auto_tagging',
                )
            if (signal.aborted) return
            this.setState({ autoTaggingModelPreference: preference ?? null })
        } catch (error) {
            if (signal.aborted) return
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'Auto-tagging model preference load failed',
                    errorClass: 'red',
                },
            })
            this.setState({
                modelPreferenceError: `Could not load the auto-tagging model: ${normalizeErrorMessage(error)}`,
            })
        }
    }

    /**
     * Optimistic: shows the picked model at once and saves it as the
     * auto-tagging model in Settings; restores the previous one on failure.
     */
    selectAutoTaggingModel = (value: string | number | null): void => {
        if (
            value === null ||
            !parseProviderRuntimeModelSelectionValue(String(value))
        ) {
            return
        }
        void this.updateAutoTaggingModel(String(value))
    }

    private async updateAutoTaggingModel(modelId: string): Promise<void> {
        await this.executeTask('modelPreference', async () => {
            this.modelPreferenceRequest.cancel()
            const signal = this.signal
            const previous = this.state.autoTaggingModelPreference
            const betaEnabled = previous?.betaEnabled ?? true
            this.setState({
                autoTaggingModelPreference: {
                    taskKind: 'auto_tagging',
                    connectionId: null,
                    modelId,
                    betaEnabled,
                    updatedAt: previous?.updatedAt ?? new Date().toISOString(),
                },
            })
            try {
                const preference =
                    await this.deps.bgModules.aiExecutions.updateTaskPreference(
                        'auto_tagging',
                        { connectionId: null, modelId, betaEnabled },
                    )
                if (signal.aborted) return
                this.setState({ autoTaggingModelPreference: preference })
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'Auto-tagging model preference update failed',
                        errorClass: 'red',
                    },
                })
                if (!signal.aborted) {
                    this.setState({ autoTaggingModelPreference: previous })
                }
                throw new Error(
                    `Could not change the auto-tagging model: ${normalizeErrorMessage(error)}`,
                    { cause: error },
                )
            }
        })
    }

    openSupportChat = (event: { currentTarget: Element }): void => {
        const anchor = event.currentTarget
        void this.executeTask('support', async () => {
            try {
                await this.currentInputs.uiCapabilities.supportChat.openSupportChat(
                    {
                        getCurrentUser: () =>
                            this.deps.bgModules.auth.getCurrentUser(),
                        anchor,
                    },
                )
                if (this.signal.aborted) return
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'Failed to open auto-tagging support chat',
                        errorClass: 'yellow',
                    },
                })
                throw error
            }
        })
    }

    confirmDeleteCurrentRule = async (): Promise<void> => {
        if (
            !(await this.plugins.confirmation.request({
                title: 'Delete auto-tag rule',
                description: 'Delete this auto-tag rule?',
                confirmLabel: 'Delete',
            }))
        ) {
            return
        }
        await this.deleteCurrentRule()
    }

    startCreatingRuleFromButton = (): void => {
        this.startCreatingRule()
    }

    closeQueueAndStartCreatingRule = (): void => {
        this.closeBackfillQueue()
        this.startCreatingRule()
    }

    private async saveCurrentRuleAndCloseMenu(): Promise<string | null> {
        const ruleId = await this.saveCurrentRule()
        if (ruleId) {
            this.closeSaveMenu()
        }
        return ruleId
    }

    saveCurrentRule = async (): Promise<string | null> => {
        let savedRuleId: string | null = null
        await this.executeTask('save', async () => {
            const addTagIds = getExistingAddTagIds(this.state)
            if (addTagIds.length === 0) {
                this.setState({
                    errorMessage: 'Choose at least one tag to add.',
                })
                throw new Error('Choose at least one tag to add.')
            }

            const rulesError = this.state.rulesTextError
                ? 'Fix the rule text before saving.'
                : findIncompleteRuleCondition(this.state.rulesExpression)
            if (rulesError) {
                this.setState({ errorMessage: rulesError })
                throw new Error(rulesError)
            }

            const conditionExpression = this.buildFullConditionExpression()
            const ruleConditions = collectRuleConditions(
                this.state.rulesExpression,
            )
            // The designer starts with an AI prompt condition, so the check
            // that runs when a condition becomes an AI prompt is not enough.
            if (
                ruleConditions.some((condition) => condition.type === 'ai') &&
                !this.canUseRuleKind('ai')
            ) {
                throw new Error('An AI prompt rule needs an AI subscription.')
            }

            this.setState({ errorMessage: null })
            const data = {
                tag_id: addTagIds[0],
                add_tag_ids: addTagIds,
                enabled: this.state.enabled,
                text_queries: ruleConditions.flatMap((condition) =>
                    condition.type === 'keyword' && condition.text.trim()
                        ? [condition.text.trim()]
                        : [],
                ),
                ai_prompt:
                    collectAutoTaggingAiPrompts(conditionExpression).join(
                        '\n\n',
                    ) || null,
                content_types: [
                    ...new Set(
                        ruleConditions.flatMap((condition) =>
                            condition.type === 'contentType'
                                ? [condition.contentType]
                                : [],
                        ),
                    ),
                ],
                condition_expression: conditionExpression,
            }

            const editingRuleId = this.state.editingRuleId
            const signal = this.signal
            try {
                if (this.state.isCreatingRule || !editingRuleId) {
                    const ruleId =
                        await this.deps.globalLogic.plugins.autoTagging.createRule(
                            data,
                        )
                    savedRuleId = ruleId
                    if (signal.aborted) return
                    this.setState({
                        editingRuleId: ruleId,
                        isCreatingRule: false,
                    })
                    this.showList()
                } else {
                    await this.deps.globalLogic.plugins.autoTagging.updateRule(
                        editingRuleId,
                        data,
                    )
                    savedRuleId = editingRuleId
                    if (signal.aborted) return
                    if (this.state.editingRuleId === editingRuleId) {
                        this.showList()
                    }
                }
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'Could not save auto-tagging rule',
                        errorClass: 'red',
                    },
                })
                if (!signal.aborted) {
                    this.setState({
                        errorMessage: normalizeErrorMessage(error),
                    })
                }
                throw new Error(normalizeErrorMessage(error), { cause: error })
            }
        })
        return savedRuleId
    }

    deleteCurrentRule = async () => {
        const ruleId = this.state.editingRuleId
        if (!ruleId) return
        await this.executeTask('save', async () => {
            this.setState({ errorMessage: null })
            try {
                await this.deps.globalLogic.plugins.autoTagging.deleteRule(
                    ruleId,
                )
                if (this.signal.aborted) return
                this.showList()
            } catch (error) {
                this.setState({
                    errorMessage: normalizeErrorMessage(error),
                })
                throw new Error(normalizeErrorMessage(error))
            }
        })
    }
}
