import { Effect } from 'effect'
import {
    getMemexAction,
    type ExecuteMemexActionInput,
    type ExecuteMemexActionOutput,
    type MemexActionId,
} from '@app/common/features/agent-actions'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { asRecord, invoke, requireUserId } from './action-input'
import { ensureMcpApiKeyEffect } from '../../users/logic/ensure-mcp-api-key'
import {
    getSafeSettings,
    updateSafeSettings,
    updateSettingsBlocklist,
} from './settings-actions'

const ACCOUNT_ACTION_IDS = new Set<MemexActionId>([
    'x.credentials.status',
    'x.credentials.prepare',
    'x.credentials.save',
    'settings.get',
    'settings.update',
    'settings.update_blocklist',
    'billing.checkout',
    'content.get',
    'account.create_api_key',
])

function tryPromise<A>(tryFn: () => Promise<A>): Effect.Effect<A, unknown> {
    return Effect.tryPromise({
        try: tryFn,
        catch: (error) => error,
    })
}

export function isAccountActionId(actionId: string): actionId is MemexActionId {
    return ACCOUNT_ACTION_IDS.has(actionId as MemexActionId)
}

/** The account and settings actions, which AgentActionsLogic runs through executeAccountActionWorkflow. */
export function executeAccountAction({
    actionId,
    input,
    deps,
}: {
    actionId: MemexActionId
    input: Record<string, unknown>
    deps: FunctionHandlerDeps
}): Effect.Effect<unknown, unknown> {
    switch (actionId) {
        case 'x.credentials.status':
            return tryPromise(() =>
                deps.twitterWorkflow.credentialSetup.status(input, deps.userId),
            )
        case 'x.credentials.prepare':
            return tryPromise(() =>
                deps.twitterWorkflow.credentialSetup.prepare(
                    input,
                    deps.userId,
                ),
            ).pipe(Effect.uninterruptible)
        case 'x.credentials.save':
            return tryPromise(() =>
                deps.twitterWorkflow.credentialSetup.save(input, deps),
            ).pipe(Effect.uninterruptible)
        case 'settings.get':
            return tryPromise(() =>
                getSafeSettings(
                    deps,
                    Array.isArray(input.sections)
                        ? input.sections.filter(
                              (section): section is string =>
                                  typeof section === 'string',
                          )
                        : undefined,
                ),
            )
        case 'settings.update':
            return tryPromise(() => updateSafeSettings(input, deps)).pipe(
                Effect.uninterruptible,
            )
        case 'settings.update_blocklist':
            return tryPromise(() => updateSettingsBlocklist(input, deps)).pipe(
                Effect.uninterruptible,
            )
        case 'billing.checkout':
            // Only the listed fields pass, so an agent can never set
            // useSavedCard and spend the user's saved card.
            return tryPromise(() =>
                invoke({
                    deps,
                    name: 'checkout',
                    input: {
                        planId: input.planId,
                        ...(input.variantId !== undefined
                            ? { variantId: input.variantId }
                            : {}),
                        ...(input.payment !== undefined
                            ? { payment: asRecord(input.payment) }
                            : {}),
                    },
                }),
            ).pipe(Effect.uninterruptible)
        case 'content.get':
            return tryPromise(() =>
                invoke({
                    deps,
                    name: 'get-content',
                    input: { url: input.url, mode: input.mode },
                }),
            )
        case 'account.create_api_key':
            // Rule W: creating an API key persists to user settings and finishes even if the caller disconnects.
            return Effect.gen(function* () {
                const userId = yield* Effect.try({
                    try: () => requireUserId(deps),
                    catch: (error) => error,
                })
                // An OAuth token or API key must not widen itself to the full key.
                if (deps.authClaims == null || deps.isServiceRequest) {
                    return yield* Effect.fail(
                        Object.assign(
                            new Error(
                                'Creating an API key needs a sign-in session',
                            ),
                            { httpStatus: 403 },
                        ),
                    )
                }
                const apiKey = yield* ensureMcpApiKeyEffect(
                    userId,
                    deps.storage.user,
                )
                return { apiKey, userId }
            }).pipe(Effect.uninterruptible)
        default:
            return Effect.fail(
                new Error(
                    `Action ${actionId} is not executable in the hosted backend target`,
                ),
            )
    }
}

export function executeAccountActionWorkflow(
    request: ExecuteMemexActionInput,
    deps: FunctionHandlerDeps,
): Effect.Effect<ExecuteMemexActionOutput, unknown> {
    return Effect.gen(function* () {
        if (deps.userId) {
            const userId = deps.userId
            yield* Effect.ignore(
                tryPromise(() =>
                    deps.mcpRuntimeWorkflow.touchXSyncActivity(userId),
                ),
            )
        }
        yield* Effect.try({
            try: () => requireUserId(deps),
            catch: (error) => error,
        })
        const actionId = request.actionId as MemexActionId
        yield* Effect.try({
            try: () => getMemexAction(actionId),
            catch: (error) => error,
        })
        const output = yield* executeAccountAction({
            actionId,
            input: asRecord(request.input),
            deps,
        })
        return {
            status: 'completed' as const,
            actionId,
            output,
        }
    })
}
