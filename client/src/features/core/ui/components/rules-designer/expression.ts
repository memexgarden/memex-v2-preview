import {
    isPersistedContentEntityType,
    type PersistedContentEntityType,
} from '@app/common/features/page-interactions/content-entity-types'

/**
 * The rule tree that the rules designer edits, modelled on the when-clause
 * editor of T3 Code: a condition holds one value, groups combine conditions
 * with "and" or "or", and "not" negates a condition or a group.
 */
export type RuleConditionKind =
    | 'keyword'
    | 'contentType'
    | 'tag'
    | 'created'
    | 'ai'

export type RuleAiApplyTo = 'summary' | 'fullContent'

export type RuleCondition =
    | { type: 'keyword'; text: string }
    | { type: 'contentType'; contentType: PersistedContentEntityType }
    | { type: 'tag'; tagId: string }
    | { type: 'created'; start?: number; end?: number }
    | {
          type: 'ai'
          prompt: string
          /** The owner's id for this prompt, such as a view's AI filter id. */
          ref?: string
          applyTo?: RuleAiApplyTo
      }

export type RuleGroupOperator = 'AND' | 'OR'

export type RuleGroup = {
    type: 'group'
    operator: RuleGroupOperator
    children: RuleExpression[]
}

export type RuleNot = { type: 'not'; child: RuleExpression }

export type RuleExpression = RuleCondition | RuleGroup | RuleNot

/** Child indexes from the root: a group's child index, or 0 for a not. */
export type RulePath = number[]

export type RuleTag = { id: string; name: string }

export const RULE_CONDITION_KIND_LABELS: Record<RuleConditionKind, string> = {
    keyword: 'Keyword',
    contentType: 'Content type',
    tag: 'Tag',
    created: 'Created',
    ai: 'AI prompt',
}

const KIND_BY_KEY: Record<string, RuleConditionKind> = {
    keyword: 'keyword',
    type: 'contentType',
    tag: 'tag',
    created: 'created',
    ai: 'ai',
}

const KEY_BY_KIND: Record<RuleConditionKind, string> = {
    keyword: 'keyword',
    contentType: 'type',
    tag: 'tag',
    created: 'created',
    ai: 'ai',
}

export function isRuleCondition(node: RuleExpression): node is RuleCondition {
    return node.type !== 'group' && node.type !== 'not'
}

export function getRuleConditionParts(
    node: RuleExpression,
): { condition: RuleCondition; negated: boolean } | null {
    if (isRuleCondition(node)) return { condition: node, negated: false }
    if (node.type === 'not' && isRuleCondition(node.child)) {
        return { condition: node.child, negated: true }
    }
    return null
}

export function createDefaultRuleCondition(
    kind: RuleConditionKind,
    tags: readonly RuleTag[] = [],
): RuleCondition {
    if (kind === 'contentType')
        return { type: 'contentType', contentType: 'web' }
    if (kind === 'tag') return { type: 'tag', tagId: tags[0]?.id ?? '' }
    if (kind === 'created') return { type: 'created' }
    if (kind === 'ai') return { type: 'ai', prompt: '' }
    return { type: 'keyword', text: '' }
}

/** A new group as T3 Code adds it: a condition and its negation. */
export function createDefaultRuleGroup(
    operator: RuleGroupOperator,
    kind: RuleConditionKind,
): RuleGroup {
    return {
        type: 'group',
        operator,
        children: [
            createDefaultRuleCondition(kind),
            { type: 'not', child: createDefaultRuleCondition(kind) },
        ],
    }
}

export function getRuleNode(
    root: RuleExpression,
    path: RulePath,
): RuleExpression | null {
    let node: RuleExpression | undefined = root
    for (const index of path) {
        if (!node) return null
        node =
            node.type === 'group'
                ? node.children[index]
                : node.type === 'not' && index === 0
                  ? node.child
                  : undefined
    }
    return node ?? null
}

/** Replaces the node at `path`; `null` removes it from its group. */
export function replaceRuleNode(
    root: RuleExpression,
    path: RulePath,
    next: RuleExpression | null,
): RuleExpression | null {
    const [index, ...rest] = path
    if (index == null) return next
    if (root.type === 'not') {
        const child = replaceRuleNode(root.child, rest, next)
        return child ? { type: 'not', child } : null
    }
    if (root.type !== 'group') return root
    const target = root.children[index]
    if (!target) return root
    const replaced = replaceRuleNode(target, rest, next)
    const children = replaced
        ? root.children.map((child, childIndex) =>
              childIndex === index ? replaced : child,
          )
        : root.children.filter((_, childIndex) => childIndex !== index)
    return { ...root, children }
}

/**
 * The root the designer shows: always a group, so a single condition already
 * has the group header to add more. An empty root group is no rule.
 */
export function normalizeRuleRoot(
    node: RuleExpression | null,
): RuleExpression | null {
    if (!node) return null
    if (node.type !== 'group') {
        return { type: 'group', operator: 'AND', children: [node] }
    }
    return node.children.length === 0 ? null : node
}

/**
 * Removes the node at `path`. As in T3 Code, a nested group left with one
 * child becomes that child, and an emptied nested group becomes a default
 * condition. The root group stays a group, and is no rule once empty.
 */
export function removeRuleNode(
    root: RuleExpression,
    path: RulePath,
    defaultKind: RuleConditionKind,
): RuleExpression | null {
    if (path.length === 0) return null
    const parentPath = path.slice(0, -1)
    const parent = getRuleNode(root, parentPath)
    if (!parent || parent.type !== 'group') {
        return replaceRuleNode(root, parentPath, null)
    }
    const children = parent.children.filter(
        (_, index) => index !== path[path.length - 1],
    )
    if (parentPath.length === 0) {
        return children.length === 0 ? null : { ...parent, children }
    }
    const nextParent: RuleExpression =
        children.length === 0
            ? createDefaultRuleCondition(defaultKind)
            : children.length === 1
              ? children[0]
              : { ...parent, children }
    return replaceRuleNode(root, parentPath, nextParent)
}

export function setRuleNegated(
    node: RuleExpression,
    negated: boolean,
): RuleExpression {
    if (node.type === 'not') return negated ? node : node.child
    return negated ? { type: 'not', child: node } : node
}

/** Adds `child` to the root, joining with "and" as T3 Code does. */
export function appendToRuleRoot(
    root: RuleExpression | null,
    child: RuleExpression,
): RuleExpression {
    if (!root) return child
    if (root.type === 'group' && root.operator === 'AND') {
        return { ...root, children: [...root.children, child] }
    }
    return { type: 'group', operator: 'AND', children: [root, child] }
}

export function collectRuleConditions(
    node: RuleExpression | null,
): RuleCondition[] {
    if (!node) return []
    if (node.type === 'group')
        return node.children.flatMap(collectRuleConditions)
    if (node.type === 'not') return collectRuleConditions(node.child)
    return [node]
}

/** The message for the first condition that has no value, if any. */
export function findIncompleteRuleCondition(
    node: RuleExpression | null,
): string | null {
    for (const condition of collectRuleConditions(node)) {
        if (condition.type === 'keyword' && !condition.text.trim()) {
            return 'Enter a keyword or remove the empty keyword condition.'
        }
        if (condition.type === 'tag' && !condition.tagId) {
            return 'Choose a tag or remove the empty tag condition.'
        }
        if (
            condition.type === 'created' &&
            condition.start == null &&
            condition.end == null
        ) {
            return 'Enter a date or remove the empty created condition.'
        }
        if (condition.type === 'ai' && !condition.prompt.trim()) {
            return 'Enter a prompt or remove the empty AI prompt condition.'
        }
    }
    return null
}

/**
 * Gives AI conditions parsed from text the `ref` and `applyTo` of an AI
 * condition with the same prompt in `previous`, each used once.
 */
export function carryRuleAiRefs(
    next: RuleExpression | null,
    previous: RuleExpression | null,
): RuleExpression | null {
    if (!next) return next
    const available = collectRuleConditions(previous).filter(
        (condition) => condition.type === 'ai',
    )
    const visit = (node: RuleExpression): RuleExpression => {
        if (node.type === 'group') {
            return { ...node, children: node.children.map(visit) }
        }
        if (node.type === 'not')
            return { type: 'not', child: visit(node.child) }
        if (node.type !== 'ai' || node.ref) return node
        const matchIndex = available.findIndex(
            (candidate) =>
                candidate.type === 'ai' && candidate.prompt === node.prompt,
        )
        const match = available[matchIndex]
        if (!match || match.type !== 'ai') return node
        available.splice(matchIndex, 1)
        return {
            ...node,
            ...(match.ref ? { ref: match.ref } : {}),
            ...(match.applyTo ? { applyTo: match.applyTo } : {}),
        }
    }
    return visit(next)
}

// Text form ---------------------------------------------------------------

const BARE_VALUE = /^[^\s()"&|]+$/

function formatRuleValue(value: string): string {
    return BARE_VALUE.test(value) ? value : JSON.stringify(value)
}

function padDatePart(value: number): string {
    return String(value).padStart(2, '0')
}

function formatRuleDate(timestamp: number | undefined): string {
    if (timestamp == null) return ''
    const date = new Date(timestamp)
    const day = `${date.getFullYear()}-${padDatePart(date.getMonth() + 1)}-${padDatePart(date.getDate())}`
    return date.getHours() === 0 && date.getMinutes() === 0
        ? day
        : `${day}T${padDatePart(date.getHours())}:${padDatePart(date.getMinutes())}`
}

function parseRuleDate(value: string): number | undefined | null {
    if (!value) return undefined
    if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(value)) return null
    const dateTime = value.includes('T') ? value : `${value}T00:00`
    // Validate the calendar fields before applying the local time zone.
    const utcDate = new Date(`${dateTime}Z`)
    if (
        !Number.isFinite(utcDate.getTime()) ||
        utcDate.toISOString().slice(0, 16) !== dateTime
    ) {
        return null
    }
    return new Date(dateTime).getTime()
}

function conditionToText(
    condition: RuleCondition,
    tagNameById: Map<string, string>,
): string {
    const key = KEY_BY_KIND[condition.type]
    if (condition.type === 'keyword') {
        return `${key}:${formatRuleValue(condition.text)}`
    }
    if (condition.type === 'contentType') {
        return `${key}:${condition.contentType}`
    }
    if (condition.type === 'tag') {
        return `${key}:${formatRuleValue(tagNameById.get(condition.tagId) ?? condition.tagId)}`
    }
    if (condition.type === 'created') {
        return `${key}:${formatRuleDate(condition.start)}..${formatRuleDate(condition.end)}`
    }
    return `${key}:${formatRuleValue(condition.prompt)}`
}

function wrapRuleText(
    node: RuleExpression,
    tagNameById: Map<string, string>,
): string {
    const text = nodeToText(node, tagNameById)
    return node.type === 'group' && node.children.length > 1
        ? `(${text})`
        : text
}

function nodeToText(
    node: RuleExpression,
    tagNameById: Map<string, string>,
): string {
    if (node.type === 'not') return `!${wrapRuleText(node.child, tagNameById)}`
    if (node.type === 'group') {
        const separator = node.operator === 'AND' ? ' && ' : ' || '
        return node.children
            .map((child) => wrapRuleText(child, tagNameById))
            .join(separator)
    }
    return conditionToText(node, tagNameById)
}

/** The text form of a rule tree, as T3 Code shows a when clause. */
export function ruleExpressionToText(
    node: RuleExpression | null,
    tags: readonly RuleTag[],
): string {
    if (!node) return ''
    return nodeToText(node, new Map(tags.map((tag) => [tag.id, tag.name])))
}

type RuleToken =
    | { type: 'and' | 'or' | 'not' | 'lparen' | 'rparen' }
    | { type: 'condition'; key: string; value: string }

type RuleParseResult =
    | { ok: true; value: RuleExpression | null }
    | { ok: false; message: string }

const SYNTAX_MESSAGE =
    'Use conditions such as keyword:word or type:web with !, &&, || and parentheses.'
const MAX_RULE_DEPTH = 32

function tokenizeRuleText(text: string): RuleToken[] | string {
    const tokens: RuleToken[] = []
    let index = 0
    while (index < text.length) {
        const current = text[index]
        if (/\s/.test(current)) {
            index += 1
            continue
        }
        if (text.startsWith('&&', index)) {
            tokens.push({ type: 'and' })
            index += 2
            continue
        }
        if (text.startsWith('||', index)) {
            tokens.push({ type: 'or' })
            index += 2
            continue
        }
        if (current === '!' || current === '(' || current === ')') {
            tokens.push({
                type:
                    current === '!'
                        ? 'not'
                        : current === '('
                          ? 'lparen'
                          : 'rparen',
            })
            index += 1
            continue
        }

        const key = /^([A-Za-z]+):/.exec(text.slice(index))
        if (!key) return SYNTAX_MESSAGE
        index += key[0].length
        if (text[index] === '"') {
            let end = index + 1
            while (end < text.length && text[end] !== '"') {
                end += text[end] === '\\' ? 2 : 1
            }
            if (end >= text.length) return 'Close the quoted value with ".'
            try {
                const value = JSON.parse(text.slice(index, end + 1)) as string
                tokens.push({ type: 'condition', key: key[1], value })
            } catch {
                return SYNTAX_MESSAGE
            }
            index = end + 1
            continue
        }
        const bare = /^[^\s()"&|]*/.exec(text.slice(index))?.[0] ?? ''
        tokens.push({ type: 'condition', key: key[1], value: bare })
        index += bare.length
    }
    return tokens
}

function parseCondition(
    key: string,
    value: string,
    kinds: readonly RuleConditionKind[],
    tags: readonly RuleTag[],
): RuleCondition | string {
    const kind = KIND_BY_KEY[key.toLowerCase()]
    const allowedKeys = kinds.map((allowed) => KEY_BY_KIND[allowed]).join(', ')
    if (!kind || !kinds.includes(kind)) {
        return `Unknown condition "${key}". Use ${allowedKeys}.`
    }
    if (kind === 'keyword') return { type: 'keyword', text: value }
    if (kind === 'ai') return { type: 'ai', prompt: value }
    if (kind === 'contentType') {
        return isPersistedContentEntityType(value)
            ? { type: 'contentType', contentType: value }
            : `Unknown content type "${value}".`
    }
    if (kind === 'tag') {
        if (!value) return { type: 'tag', tagId: '' }
        const lowerValue = value.toLowerCase()
        const tag =
            tags.find((candidate) => candidate.name === value) ??
            tags.find(
                (candidate) => candidate.name.toLowerCase() === lowerValue,
            ) ??
            tags.find((candidate) => candidate.id === value)
        return tag ? { type: 'tag', tagId: tag.id } : `Unknown tag "${value}".`
    }
    const [startText, endText, ...extra] = value.split('..')
    const start = parseRuleDate(startText ?? '')
    const end = parseRuleDate(endText ?? '')
    if (extra.length > 0 || endText == null || start === null || end === null) {
        return 'Write dates as created:2026-01-31..2026-02-28; either side can be empty.'
    }
    return {
        type: 'created',
        ...(start != null ? { start } : {}),
        ...(end != null ? { end } : {}),
    }
}

/** Parses the text form; an empty text is no rule. */
export function parseRuleExpressionText(
    text: string,
    kinds: readonly RuleConditionKind[],
    tags: readonly RuleTag[],
): RuleParseResult {
    if (!text.trim()) return { ok: true, value: null }
    const tokens = tokenizeRuleText(text)
    if (typeof tokens === 'string') return { ok: false, message: tokens }
    let index = 0
    let error: string | null = null

    const fail = (message: string): null => {
        error ??= message
        return null
    }

    const joinGroup = (
        operator: RuleGroupOperator,
        children: RuleExpression[],
    ): RuleExpression =>
        children.length === 1
            ? children[0]
            : {
                  type: 'group',
                  operator,
                  // T3 Code shows a nested group with the same operator flat.
                  children: children.flatMap((child) =>
                      child.type === 'group' && child.operator === operator
                          ? child.children
                          : [child],
                  ),
              }

    const parsePrimary = (depth: number): RuleExpression | null => {
        if (depth > MAX_RULE_DEPTH)
            return fail('The rule is nested too deeply.')
        const token = tokens[index]
        if (!token) return fail(SYNTAX_MESSAGE)
        if (token.type === 'condition') {
            index += 1
            const condition = parseCondition(
                token.key,
                token.value,
                kinds,
                tags,
            )
            return typeof condition === 'string' ? fail(condition) : condition
        }
        if (token.type === 'lparen') {
            index += 1
            const node = parseOr(depth + 1)
            if (!node) return null
            if (tokens[index]?.type !== 'rparen') {
                return fail('Close each ( with a ).')
            }
            index += 1
            return node
        }
        return fail(SYNTAX_MESSAGE)
    }

    const parseUnary = (depth: number): RuleExpression | null => {
        let notCount = 0
        while (tokens[index]?.type === 'not') {
            index += 1
            notCount += 1
        }
        let node = parsePrimary(depth + notCount)
        if (!node) return null
        for (; notCount > 0; notCount -= 1) {
            node = { type: 'not', child: node }
        }
        return node
    }

    const parseAnd = (depth: number): RuleExpression | null => {
        const first = parseUnary(depth)
        if (!first) return null
        const children = [first]
        while (tokens[index]?.type === 'and') {
            index += 1
            const next = parseUnary(depth)
            if (!next) return null
            children.push(next)
        }
        return joinGroup('AND', children)
    }

    const parseOr = (depth: number): RuleExpression | null => {
        const first = parseAnd(depth)
        if (!first) return null
        const children = [first]
        while (tokens[index]?.type === 'or') {
            index += 1
            const next = parseAnd(depth)
            if (!next) return null
            children.push(next)
        }
        return joinGroup('OR', children)
    }

    const value = parseOr(0)
    if (!value || index !== tokens.length) {
        return { ok: false, message: error ?? SYNTAX_MESSAGE }
    }
    return { ok: true, value }
}

export function formatRuleDateTimeLocal(timestamp: number | undefined): string {
    if (timestamp == null) return ''
    const date = new Date(timestamp)
    return `${date.getFullYear()}-${padDatePart(date.getMonth() + 1)}-${padDatePart(date.getDate())}T${padDatePart(date.getHours())}:${padDatePart(date.getMinutes())}`
}
