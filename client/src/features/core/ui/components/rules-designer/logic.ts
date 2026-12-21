import { Logic } from '@app/common/features/core/logic/logic'
import type { PersistedContentEntityType } from '@app/common/features/page-interactions/content-entity-types'
import {
    appendToRuleRoot,
    carryRuleAiRefs,
    createDefaultRuleCondition,
    createDefaultRuleGroup,
    getRuleConditionParts,
    getRuleNode,
    normalizeRuleRoot,
    parseRuleExpressionText,
    removeRuleNode,
    replaceRuleNode,
    ruleExpressionToText,
    setRuleNegated,
    type RuleCondition,
    type RuleConditionKind,
    type RuleExpression,
    type RuleGroupOperator,
    type RulePath,
    type RuleTag,
} from './expression'

export interface RulesDesignerInputs {
    value: RuleExpression | null
    /** Condition kinds this editor offers; the first is the default. */
    kinds: readonly RuleConditionKind[]
    tags: readonly RuleTag[]
    onChange: (value: RuleExpression | null) => void
    /** The parse error of the text field, or `null` when it is valid. */
    onTextErrorChange?: (error: string | null) => void
    /** Returns false to refuse a kind, after the owner tells the person why. */
    canUseKind?: (kind: RuleConditionKind) => boolean
}

export interface RulesDesignerState {
    expressionDraft: string
    parseError: string | null
    /** `${pathKey}:${slot}` of the open select, if any. */
    openSelectKey: string | null
    /** Path key of the keyword row that takes focus when it renders. */
    focusKeywordPathKey: string | null
}

function tagsKey(tags: readonly RuleTag[]): string {
    return tags.map((tag) => `${tag.id}\u0000${tag.name}`).join('\u0001')
}

function dateTimeLocalToTimestamp(value: string): number | undefined {
    if (!value.trim()) return undefined
    const timestamp = new Date(value).getTime()
    return Number.isFinite(timestamp) ? timestamp : undefined
}

export function getRulePathKey(path: RulePath): string {
    return path.length === 0 ? 'root' : path.join('.')
}

/**
 * The when-clause editor of T3 Code for Memex rules: the text field and the
 * tree edit the same expression, and each tree edit rewrites the text.
 */
export class RulesDesignerLogic extends Logic<
    object & { initialInputs: RulesDesignerInputs },
    RulesDesignerState
> {
    private lastEmittedValue: RuleExpression | null

    constructor(deps: object & { initialInputs: RulesDesignerInputs }) {
        const { value, tags } = deps.initialInputs
        super({
            deps,
            initialState: {
                expressionDraft: ruleExpressionToText(value, tags),
                parseError: null,
                openSelectKey: null,
                focusKeywordPathKey: null,
            },
        })
        this.lastEmittedValue = value
    }

    protected onInputsChange(previous: RulesDesignerInputs): void {
        const { value, tags } = this.currentInputs
        const valueReplaced =
            value !== previous.value && value !== this.lastEmittedValue
        const tagsRenamed =
            this.state.parseError == null &&
            tagsKey(tags) !== tagsKey(previous.tags)
        if (!valueReplaced && !tagsRenamed) return
        this.lastEmittedValue = value
        this.setState({
            expressionDraft: ruleExpressionToText(value, tags),
            parseError: null,
        })
        if (valueReplaced) this.currentInputs.onTextErrorChange?.(null)
    }

    private get value(): RuleExpression | null {
        return normalizeRuleRoot(this.currentInputs.value)
    }

    private get defaultKind(): RuleConditionKind {
        return this.currentInputs.kinds[0] ?? 'keyword'
    }

    private emit(next: RuleExpression | null): void {
        const normalized = normalizeRuleRoot(next)
        this.lastEmittedValue = normalized
        this.currentInputs.onChange(normalized)
    }

    private commit(next: RuleExpression | null): void {
        if (this.state.parseError != null) return
        this.setState({
            expressionDraft: ruleExpressionToText(
                next,
                this.currentInputs.tags,
            ),
            parseError: null,
        })
        this.currentInputs.onTextErrorChange?.(null)
        this.emit(next)
    }

    private replaceAt(path: RulePath, node: RuleExpression): void {
        const root = this.value
        if (!root) return
        this.commit(replaceRuleNode(root, path, node))
    }

    private updateConditionAt(
        path: RulePath,
        update: (condition: RuleCondition) => RuleCondition | null,
    ): void {
        const root = this.value
        const node = root ? getRuleNode(root, path) : null
        const parts = node ? getRuleConditionParts(node) : null
        if (!parts) return
        const next = update(parts.condition)
        if (!next) return
        this.replaceAt(path, setRuleNegated(next, parts.negated))
    }

    setExpressionDraft = (expressionDraft: string): void => {
        const result = parseRuleExpressionText(
            expressionDraft,
            this.currentInputs.kinds,
            this.currentInputs.tags,
        )
        const parseError = result.ok ? null : result.message
        this.setState({
            expressionDraft,
            parseError,
            ...(parseError != null ? { openSelectKey: null } : {}),
        })
        this.currentInputs.onTextErrorChange?.(parseError)
        if (result.ok) this.emit(carryRuleAiRefs(result.value, this.value))
    }

    addRootCondition = (): void => {
        this.commit(
            appendToRuleRoot(
                this.value,
                createDefaultRuleCondition(
                    this.defaultKind,
                    this.currentInputs.tags,
                ),
            ),
        )
    }

    addRootGroup = (): void => {
        this.commit(
            appendToRuleRoot(
                this.value,
                createDefaultRuleGroup('OR', this.defaultKind),
            ),
        )
    }

    addCondition = (path: RulePath): void => {
        const node = this.value ? getRuleNode(this.value, path) : null
        if (node?.type !== 'group') return
        this.replaceAt(path, {
            ...node,
            children: [
                ...node.children,
                createDefaultRuleCondition(
                    this.defaultKind,
                    this.currentInputs.tags,
                ),
            ],
        })
    }

    addGroup = (path: RulePath): void => {
        const node = this.value ? getRuleNode(this.value, path) : null
        if (node?.type !== 'group') return
        this.replaceAt(path, {
            ...node,
            children: [
                ...node.children,
                createDefaultRuleGroup(
                    node.operator === 'AND' ? 'OR' : 'AND',
                    this.defaultKind,
                ),
            ],
        })
    }

    setGroupOperator = (path: RulePath, operator: RuleGroupOperator): void => {
        const node = this.value ? getRuleNode(this.value, path) : null
        if (node?.type !== 'group' || node.operator === operator) return
        this.replaceAt(path, { ...node, operator })
    }

    selectGroupOperator = (path: RulePath, value: unknown): void => {
        if (value === 'AND' || value === 'OR') {
            this.setGroupOperator(path, value)
        }
    }

    setNegated = (path: RulePath, negated: boolean): void => {
        const node = this.value ? getRuleNode(this.value, path) : null
        if (!node) return
        this.replaceAt(path, setRuleNegated(node, negated))
    }

    remove = (path: RulePath): void => {
        const root = this.value
        if (!root) return
        this.commit(removeRuleNode(root, path, this.defaultKind))
    }

    selectConditionKind = (path: RulePath, value: unknown): void => {
        const kind = this.currentInputs.kinds.find(
            (candidate) => candidate === value,
        )
        if (!kind || this.currentInputs.canUseKind?.(kind) === false) return
        this.updateConditionAt(path, (condition) =>
            condition.type === kind
                ? null
                : createDefaultRuleCondition(kind, this.currentInputs.tags),
        )
    }

    setKeyword = (path: RulePath, text: string): void => {
        this.updateConditionAt(path, (condition) =>
            condition.type === 'keyword' ? { ...condition, text } : null,
        )
    }

    handleKeywordKeyDown = (
        path: RulePath,
        event: {
            key: string
            nativeEvent: { isComposing: boolean }
            preventDefault(): void
        },
    ): void => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
        // Enter adds a row; it must not submit a surrounding form.
        event.preventDefault()
        this.addOrKeywordAfter(path)
    }

    addOrKeywordAfter = (path: RulePath): void => {
        const root = this.value
        const node = root ? getRuleNode(root, path) : null
        const parts = node ? getRuleConditionParts(node) : null
        if (!root || !node || parts?.condition.type !== 'keyword') return
        if (!parts.condition.text.trim()) return
        const keyword: RuleExpression = { type: 'keyword', text: '' }
        const parentPath = path.slice(0, -1)
        const index = path[path.length - 1]
        const parent = getRuleNode(root, parentPath)
        if (index == null || parent?.type !== 'group') return
        if (parent.operator === 'OR' || parent.children.length === 1) {
            const children = [...parent.children]
            children.splice(index + 1, 0, keyword)
            this.setState({
                focusKeywordPathKey: getRulePathKey([...parentPath, index + 1]),
            })
            this.replaceAt(parentPath, { ...parent, operator: 'OR', children })
            return
        }
        this.setState({ focusKeywordPathKey: getRulePathKey([...path, 1]) })
        this.replaceAt(path, {
            type: 'group',
            operator: 'OR',
            children: [node, keyword],
        })
    }

    /** Ref of the keyword row named by `focusKeywordPathKey`. */
    focusKeywordInput = (element: HTMLInputElement | null): void => {
        if (!element) return
        element.focus()
        this.setState({ focusKeywordPathKey: null })
    }

    selectContentType = (path: RulePath, value: unknown): void => {
        if (typeof value !== 'string') return
        this.updateConditionAt(path, (condition) =>
            condition.type === 'contentType'
                ? {
                      ...condition,
                      contentType: value as PersistedContentEntityType,
                  }
                : null,
        )
    }

    selectTag = (path: RulePath, value: unknown): void => {
        if (typeof value !== 'string') return
        this.updateConditionAt(path, (condition) =>
            condition.type === 'tag' ? { ...condition, tagId: value } : null,
        )
    }

    setCreatedStart = (path: RulePath, value: string): void => {
        this.updateConditionAt(path, (condition) =>
            condition.type === 'created'
                ? { ...condition, start: dateTimeLocalToTimestamp(value) }
                : null,
        )
    }

    setCreatedEnd = (path: RulePath, value: string): void => {
        this.updateConditionAt(path, (condition) =>
            condition.type === 'created'
                ? { ...condition, end: dateTimeLocalToTimestamp(value) }
                : null,
        )
    }

    setAiPrompt = (path: RulePath, prompt: string): void => {
        this.updateConditionAt(path, (condition) =>
            condition.type === 'ai' ? { ...condition, prompt } : null,
        )
    }

    setOpenSelectKey = (openSelectKey: string | null): void => {
        this.setState({ openSelectKey })
    }

    changeSelectOpen = <Details>(
        key: string,
        open: boolean,
        details: Details,
        overlayOpenChange: (open: boolean, details: Details) => void,
    ): void => {
        if (open) this.setOpenSelectKey(key)
        else overlayOpenChange(open, details)
    }
}
