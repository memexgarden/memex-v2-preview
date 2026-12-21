import { Effect } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import {
    OpenRouterDecisionTransportError,
    type OpenRouterBillingContext,
    type OpenRouterServiceInterface,
} from '~/features/open-router/types'
import type { BackendSentryServiceInterface } from '~/features/error-handling/types'
import type {
    TypeSafeEvaluateOptions,
    TypeSafeEvaluation,
    TypeSafeQuestions,
    TypeSafeServiceInterface,
} from '../services/types'

import { OPENROUTER_JEV_MODEL } from '../types'

export { OPENROUTER_JEV_MODEL } from '../types'

export type JevEvaluation<Q extends TypeSafeQuestions> =
    TypeSafeEvaluation<Q> & { source: 'openrouter' | 'typesafe' }

export type JevBillingEvaluator = {
    hasApiKey(): boolean
    evaluate<const Q extends TypeSafeQuestions>(
        options: TypeSafeEvaluateOptions<Q>,
    ): Effect.Effect<JevEvaluation<Q>, unknown>
}

export class JevEvaluationLogic {
    constructor(
        private readonly deps: {
            openRouter: OpenRouterServiceInterface
            typeSafe: TypeSafeServiceInterface
            backendSentry: BackendSentryServiceInterface
        },
    ) {}

    hasApiKey(): boolean {
        return (
            this.deps.openRouter.hasApiKey() || this.deps.typeSafe.hasApiKey()
        )
    }

    forBillingContext(
        billingContext: OpenRouterBillingContext,
    ): JevBillingEvaluator {
        return {
            hasApiKey: () => this.hasApiKey(),
            evaluate: (options) => this.evaluate(options, billingContext),
        }
    }

    evaluate<const Q extends TypeSafeQuestions>(
        options: TypeSafeEvaluateOptions<Q>,
        billingContext: OpenRouterBillingContext,
    ): Effect.Effect<JevEvaluation<Q>, unknown> {
        return Effect.gen({ self: this }, function* () {
            yield* Effect.try({
                try: () => options.signal?.throwIfAborted(),
                catch: (error) => error,
            })
            if (
                this.deps.openRouter.evaluateDecisions &&
                (yield* Effect.tryPromise({
                    try: () => this.deps.openRouter.supportsChat(),
                    catch: (error) => error,
                }))
            ) {
                const openRouterResult = yield* Effect.tryPromise({
                    try: (effectSignal) => {
                        if (!this.deps.openRouter.evaluateDecisions) {
                            return Promise.reject(
                                new Error(
                                    'OpenRouter decisions are unavailable',
                                ),
                            )
                        }
                        return this.deps.openRouter.evaluateDecisions({
                            ...options,
                            signal: options.signal
                                ? combineSignals(options.signal, effectSignal)
                                : effectSignal,
                            model: OPENROUTER_JEV_MODEL,
                            billingContext,
                        })
                    },
                    catch: (error) => error,
                }).pipe(
                    Effect.map(
                        (response): JevEvaluation<Q> => ({
                            ...response.evaluation,
                            source: 'openrouter',
                        }),
                    ),
                    Effect.catch((error) => {
                        if (
                            !(
                                error instanceof
                                OpenRouterDecisionTransportError
                            ) ||
                            options.signal?.aborted
                        ) {
                            return Effect.fail(error)
                        }
                        this.deps.backendSentry.captureException(error, {
                            context: 'jev:openrouter-decision-failed',
                            extras: { model: OPENROUTER_JEV_MODEL },
                        })
                        if (!this.deps.typeSafe.hasApiKey()) {
                            return Effect.fail(error)
                        }
                        return Effect.succeed(null)
                    }),
                )
                if (openRouterResult) {
                    return openRouterResult
                }
            }

            const directModel = options.model?.startsWith('jev-')
                ? options.model
                : undefined
            const response = yield* Effect.tryPromise({
                try: (effectSignal) =>
                    this.deps.typeSafe.evaluate({
                        ...options,
                        signal: options.signal
                            ? combineSignals(options.signal, effectSignal)
                            : effectSignal,
                        ...(directModel
                            ? { model: directModel }
                            : { model: undefined }),
                    }),
                catch: (error) => error,
            })
            return { ...response, source: 'typesafe' }
        })
    }
}
