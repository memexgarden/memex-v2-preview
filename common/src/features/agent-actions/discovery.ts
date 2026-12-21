import { MEMEX_ACTION_CATALOG } from './catalog'
import type {
    DiscoverMemexActionsInput,
    MemexActionCard,
    MemexActionApprovalMode,
    MemexActionDefinition,
    MemexActionId,
    MemexActionSurface,
} from './types'

const DEFAULT_MAX_ACTIONS = 6

function getRequestTerms(request: string | undefined): Set<string> {
    return new Set(
        (request ?? '')
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter((term) => term.length > 1),
    )
}

function isAvailableOnSurface(
    action: MemexActionDefinition,
    surface: MemexActionSurface,
): boolean {
    return Boolean(action.bindings[surface])
}

function hasRequiredScopes(
    action: MemexActionDefinition,
    grantedScopes: readonly string[] | undefined,
): boolean {
    if (!grantedScopes) return true
    return action.requiredScopes.every((scope) => grantedScopes.includes(scope))
}

function getScore(params: {
    action: MemexActionDefinition
    requestTerms: Set<string>
}): number {
    const { action, requestTerms } = params
    let score = 0

    for (const intent of action.intents) {
        const intentTerms = [...getRequestTerms(intent)]
        if (
            intentTerms.length > 0 &&
            intentTerms.every((term) => requestTerms.has(term))
        ) {
            score += 4
        }
    }

    return score
}

export function getMemexAction(actionId: MemexActionId): MemexActionDefinition {
    const action = MEMEX_ACTION_CATALOG.find(
        (candidate) => candidate.id === actionId,
    )
    if (!action) {
        throw new Error(`Unknown Memex action: ${actionId}`)
    }
    return action
}

export function getMemexActionByBinding(params: {
    surface: MemexActionSurface
    name: string
}): MemexActionDefinition | undefined {
    return MEMEX_ACTION_CATALOG.find(
        (action) => action.bindings[params.surface] === params.name,
    )
}

export function getMemexActionApprovalMode(
    action: MemexActionDefinition,
    surface: MemexActionSurface,
): MemexActionApprovalMode {
    return typeof action.approval === 'string'
        ? action.approval
        : (action.approval[surface] ?? 'none')
}

export function toMemexActionCard(
    action: MemexActionDefinition,
    surface: MemexActionSurface,
): MemexActionCard {
    const binding = action.bindings[surface]
    if (!binding) {
        throw new Error(`Action ${action.id} is not available on ${surface}`)
    }

    return {
        id: action.id,
        name: surface === 'mcp' ? action.api.mcpToolName : binding,
        description: action.description,
        inputSummary:
            action.inputSummaryBySurface?.[surface] ?? action.inputSummary,
        effect: action.effect,
        approval: getMemexActionApprovalMode(action, surface),
        requiredScopes: action.requiredScopes,
    }
}

export function discoverMemexActions(
    input: DiscoverMemexActionsInput,
): MemexActionCard[] {
    return discoverMemexActionsFromCatalog(input, MEMEX_ACTION_CATALOG)
}

export function discoverMemexActionsFromCatalog(
    input: DiscoverMemexActionsInput,
    catalog: readonly MemexActionDefinition[],
): MemexActionCard[] {
    const requestTerms = getRequestTerms(input.request)
    const maxActions = Math.max(
        1,
        Math.min(input.maxActions ?? DEFAULT_MAX_ACTIONS, 8),
    )

    const availableActions = catalog
        .filter(
            (action) =>
                action.discoverable !== false &&
                isAvailableOnSurface(action, input.surface) &&
                hasRequiredScopes(action, input.grantedScopes),
        )
        .map((action) => ({
            action,
            score: getScore({
                action,
                requestTerms,
            }),
        }))

    const actions = availableActions.some(({ score }) => score > 0)
        ? availableActions.filter(({ score }) => score > 0)
        : availableActions

    return actions
        .sort(
            (left, right) =>
                right.score - left.score ||
                left.action.id.localeCompare(right.action.id),
        )
        .slice(0, maxActions)
        .map(({ action }) => toMemexActionCard(action, input.surface))
}
