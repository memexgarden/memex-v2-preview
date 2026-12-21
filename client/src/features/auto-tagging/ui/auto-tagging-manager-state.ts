import type { TaskState } from '@app/common/features/core/logic/logic'
import type {
    AutoTaggingRuleEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { AiRuntimeTaskPreference } from '@app/common/features/ai-runtime'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { RuleExpression } from '@/features/core/ui/components/rules-designer/expression'
import { autoTaggingToRules } from './rule-expression-conversion'
import type { AppIcon } from '@/features/icons'

export interface AutoTaggingManagerState {
    loadState: TaskState
    loadError: string | null
    saveState: TaskState
    saveError: string | null
    supportState: TaskState
    supportError: string | null
    errorMessage: string | null
    mode: 'list' | 'edit'
    editingRuleId: string | null
    isCreatingRule: boolean
    tags: TagEntity[]
    enabled: boolean
    rulesExpression: RuleExpression | null
    /** The parse error of the rule text field, which blocks saving. */
    rulesTextError: string | null
    addTagIds: string[]
    postSaveRuleId: string | null
    isBackfillQueueOpen: boolean
    saveMenuReferenceRect: DOMRect | null
    /** Library items a full library backfill scans, counted when the save menu opens. */
    fullLibraryScanCount: number | null
    fullLibraryScanCountState: 'idle' | 'loading' | 'ready' | 'error'
    fullLibraryApplyState: TaskState
    fullLibraryApplyError: string | null
    /** Asks before a rule with an AI prompt analyses the full library. */
    isAiBackfillConfirmOpen: boolean
    autoTaggingModelPreference: AiRuntimeTaskPreference | null
    modelPreferenceState: TaskState
    /** A failed load or change of the auto-tagging model, shown in the confirmation. */
    modelPreferenceError: string | null
    isModelSelectOpen: boolean
    modelSelectElement: HTMLButtonElement | null
    /** Local toggle values that take precedence over server values until reset or failed save. */
    enabledOverrides: Record<string, boolean>
    /** The editor's rule and tags when it opened, to detect unsaved edits. */
    editSnapshot: string | null
}

export interface AutoTaggingManagerDependencies extends ExtUIContextType {
    isOpen?: boolean
    inline?: boolean
    initialCreateRule?: boolean
    initialRuleId?: string | null
    initialAddTagId?: string | null
    onClose: () => void
    browserWindow: Window
}

export interface AutoTaggingSaveMenuItem {
    id: 'future-saves' | 'full-library'
    label: string
    icon: AppIcon
    disabled?: boolean
    onClick: () => void
}

export function getDefaultAutoTaggingManagerState(): AutoTaggingManagerState {
    return {
        loadState: 'pristine',
        loadError: null,
        saveState: 'pristine',
        saveError: null,
        supportState: 'pristine',
        supportError: null,
        errorMessage: null,
        mode: 'list',
        editingRuleId: null,
        isCreatingRule: false,
        tags: [],
        enabled: true,
        rulesExpression: null,
        rulesTextError: null,
        addTagIds: [],
        postSaveRuleId: null,
        isBackfillQueueOpen: false,
        saveMenuReferenceRect: null,
        fullLibraryScanCount: null,
        fullLibraryScanCountState: 'idle',
        fullLibraryApplyState: 'pristine',
        fullLibraryApplyError: null,
        isAiBackfillConfirmOpen: false,
        autoTaggingModelPreference: null,
        modelPreferenceState: 'pristine',
        modelPreferenceError: null,
        isModelSelectOpen: false,
        modelSelectElement: null,
        enabledOverrides: {},
        editSnapshot: null,
    }
}

function createNewRuleExpression(): RuleExpression {
    return {
        type: 'group',
        operator: 'AND',
        children: [{ type: 'ai', prompt: '' }],
    }
}

function withEditSnapshot(
    state: AutoTaggingManagerState,
): AutoTaggingManagerState {
    return { ...state, editSnapshot: getEditSnapshot(state) }
}

export function getEditSnapshot(
    state: Pick<AutoTaggingManagerState, 'rulesExpression' | 'addTagIds'>,
): string {
    return JSON.stringify([state.rulesExpression, state.addTagIds])
}

export function getCreatingRuleState(
    state: AutoTaggingManagerState,
    initialAddTagId?: string | null,
): AutoTaggingManagerState {
    return withEditSnapshot({
        ...state,
        mode: 'edit',
        editingRuleId: null,
        isCreatingRule: true,
        enabled: true,
        rulesExpression: createNewRuleExpression(),
        rulesTextError: null,
        addTagIds: initialAddTagId ? [initialAddTagId] : [],
        saveState: 'pristine',
        saveError: null,
        errorMessage: null,
        postSaveRuleId: null,
    })
}

export function getEditingRuleState(
    state: AutoTaggingManagerState,
    rule: AutoTaggingRuleEntity,
): AutoTaggingManagerState {
    return withEditSnapshot({
        ...state,
        mode: 'edit',
        editingRuleId: rule.id,
        isCreatingRule: false,
        enabled: rule.enabled,
        rulesExpression: autoTaggingToRules(rule.condition_expression),
        rulesTextError: null,
        addTagIds: rule.add_tag_ids,
        saveState: 'pristine',
        saveError: null,
        errorMessage: null,
        postSaveRuleId: null,
    })
}

export function getInitialAutoTaggingManagerLogicState(
    deps: Pick<
        AutoTaggingManagerDependencies,
        'browserWindow' | 'services' | 'globalLogic' | 'bgModules' | 'storage'
    >,
    props: Omit<
        AutoTaggingManagerDependencies,
        'browserWindow' | 'services' | 'globalLogic' | 'bgModules' | 'storage'
    >,
): AutoTaggingManagerState {
    const initialState = getDefaultAutoTaggingManagerState()
    if (props.initialRuleId) {
        const rule = deps.globalLogic.plugins.autoTagging.rules.find(
            (candidate) => candidate.id === props.initialRuleId,
        )
        if (rule) {
            return getEditingRuleState(initialState, rule)
        }
    }

    if (props.initialAddTagId || props.initialCreateRule) {
        return getCreatingRuleState(initialState, props.initialAddTagId)
    }

    return initialState
}
