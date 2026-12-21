const VISUAL_ASSERTION_TYPES = new Set([
    'ensure_pressed',
    'ensure_visible_by_clicking',
    'wait_for',
    'wait_for_any',
    'wait_for_absent',
    'wait_for_text',
    'wait_for_url',
    'wait_for_target_transition',
    'wait_for_target_url',
])

const SELF_ASSERTING_ACTION_TYPES = new Set([
    'ensure_pressed',
    'ensure_visible_by_clicking',
])

export function assertRouteMutationContracts(
    route,
    availableStorageVerifications,
) {
    if (!Array.isArray(route?.persistentMutations)) {
        throw new Error(
            `${route?.id ?? 'Route'} must declare persistentMutations, including an empty array when it has no persistent UI action`,
        )
    }
    if (!Array.isArray(route.steps)) {
        throw new Error(`${route.id} must define route steps`)
    }

    const stepsById = new Map(
        route.steps.map((step, index) => [step.id, { ...step, index }]),
    )
    for (const mutation of route.persistentMutations) {
        const action = stepsById.get(mutation.actionId)
        const visualAssertion = stepsById.get(mutation.visualAssertionStepId)
        if (!action) {
            throw new Error(
                `${route.id} persistent mutation references missing action ${mutation.actionId}`,
            )
        }
        if (
            !visualAssertion ||
            !VISUAL_ASSERTION_TYPES.has(visualAssertion.type)
        ) {
            throw new Error(
                `${route.id} persistent mutation ${mutation.actionId} requires a visible post-action assertion`,
            )
        }
        if (visualAssertion.index < action.index) {
            throw new Error(
                `${route.id} visual assertion ${mutation.visualAssertionStepId} precedes ${mutation.actionId}`,
            )
        }
        if (
            visualAssertion.index === action.index &&
            !SELF_ASSERTING_ACTION_TYPES.has(action.type)
        ) {
            throw new Error(
                `${route.id} visual assertion ${mutation.visualAssertionStepId} must follow ${mutation.actionId}`,
            )
        }
        if (!availableStorageVerifications.has(mutation.storageVerification)) {
            throw new Error(
                `${route.id} persistent mutation ${mutation.actionId} requires ${mutation.storageVerification} verification for this case`,
            )
        }
        if (
            mutation.storageVerification === 'browser_session' &&
            !route.steps
                .slice(action.index + 1, visualAssertion.index)
                .some((step) => step.type === 'reload')
        ) {
            throw new Error(
                `${route.id} browser-session mutation ${mutation.actionId} must visually survive a reload`,
            )
        }
    }
}
