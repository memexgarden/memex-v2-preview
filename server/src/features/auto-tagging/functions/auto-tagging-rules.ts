import type {
    CreateAutoTaggingRuleInput,
    CreateAutoTaggingRuleOutput,
    ListAutoTaggingRulesInput,
    ListAutoTaggingRulesOutput,
} from '@app/common/features/auto-tagging/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { AutoTaggingRulesLogic } from '../logic/rules'

export const listAutoTaggingRulesOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}

export const createAutoTaggingRuleOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}

function requireUserId(deps: FunctionHandlerDeps): string {
    if (!deps.userId) {
        throw new Error('Authentication required')
    }

    return deps.userId
}

export async function listAutoTaggingRules(
    _input: ListAutoTaggingRulesInput,
    deps: FunctionHandlerDeps,
): Promise<ListAutoTaggingRulesOutput> {
    const userId = requireUserId(deps)
    return new AutoTaggingRulesLogic(deps).list(userId)
}

export async function createAutoTaggingRule(
    input: CreateAutoTaggingRuleInput,
    deps: FunctionHandlerDeps,
): Promise<CreateAutoTaggingRuleOutput> {
    const userId = requireUserId(deps)
    return new AutoTaggingRulesLogic(deps).create(input, userId)
}
