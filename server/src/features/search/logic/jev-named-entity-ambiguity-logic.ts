import { Effect } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import { Logic } from '@app/common/features/core/logic/logic'
import { runBoundaryEffect } from '../../core/handlers/handler-effect'
import type { TypeSafeQuestion } from '../../typesafe/services/types'
import type {
    JevBillingContext,
    JevSearchDeps,
    QueryNamedEntityAmbiguityDecision,
    QueryNamedEntityAmbiguityInput,
    QueryNamedEntityCandidate,
} from './types'

type ChoiceQuestion = Extract<TypeSafeQuestion, { type: 'choice' }>

const NO_IDENTITY_CHOICE = 'none'

function describeCandidate(candidate: QueryNamedEntityCandidate): string {
    return [
        `${candidate.canonicalName} (${candidate.kind})`,
        candidate.matchedAlias !== candidate.canonicalName
            ? `also known as ${candidate.matchedAlias}`
            : undefined,
        candidate.description,
        candidate.disambiguationHint,
    ]
        .filter((part) => part != null && part.trim().length > 0)
        .join('. ')
}

/** Picks which candidate identity, if any, a query mention names. */
export class JevNamedEntityAmbiguityLogic extends Logic<JevSearchDeps, object> {
    constructor(deps: JevSearchDeps) {
        super({ deps, initialState: {} })
    }

    resolve(params: {
        input: QueryNamedEntityAmbiguityInput
        billingContext: JevBillingContext
        signal?: AbortSignal
    }): Promise<QueryNamedEntityAmbiguityDecision[]> {
        return runBoundaryEffect(this.resolveEffect(params), {
            signal: params.signal,
        })
    }

    resolveEffect(params: {
        input: QueryNamedEntityAmbiguityInput
        billingContext: JevBillingContext
        signal?: AbortSignal
    }): Effect.Effect<QueryNamedEntityAmbiguityDecision[], unknown> {
        return Effect.gen({ self: this }, function* () {
            const { input, billingContext, signal } = params
            if (input.cases.length === 0) {
                return []
            }
            const supportsChat = yield* this.deps.services.openRouter
                .supportsChatEffect
                ? this.deps.services.openRouter.supportsChatEffect()
                : Effect.tryPromise({
                      try: () => this.deps.services.openRouter.supportsChat(),
                      catch: (error) => error,
                  })
            if (!supportsChat && !this.deps.services.typeSafe.hasApiKey()) {
                return yield* Effect.fail(
                    new Error('Named entity resolution requires a Jev API key'),
                )
            }
            const questions: Record<string, ChoiceQuestion> = {}
            for (const { mention, candidates } of input.cases) {
                questions[mention.key] = {
                    type: 'choice',
                    instructions: `Which specific named identity does "${mention.text}" name in the search query? Choose a candidate only with strong evidence in the query that this exact identity is meant; a sole candidate is not proof. A generic category, a common-word sense, an ambiguous name, a different product version and a related brand are not the same identity.`,
                    criteria: {
                        ...Object.fromEntries(
                            candidates.map((candidate) => [
                                candidate.namedEntityId,
                                describeCandidate(candidate),
                            ]),
                        ),
                        [NO_IDENTITY_CHOICE]:
                            'None of these; the query uses the words in a general sense, or the identity is unclear.',
                    },
                }
            }
            const evaluation = yield* Effect.tryPromise({
                try: (effectSignal) =>
                    this.deps.evaluateJev(
                        {
                            state: { query: input.query },
                            questions,
                            signal: signal
                                ? combineSignals(signal, effectSignal)
                                : effectSignal,
                        },
                        billingContext,
                    ),
                catch: (error) => error,
            })
            const decisions: QueryNamedEntityAmbiguityDecision[] = []
            for (const { mention } of input.cases) {
                const answer = evaluation.answers[mention.key]
                if (!answer) {
                    return yield* Effect.fail(
                        new Error(
                            `Jev omitted named entity resolution ${mention.key}`,
                        ),
                    )
                }
                if (answer.choice === NO_IDENTITY_CHOICE) {
                    decisions.push({ mentionKey: mention.key })
                    continue
                }
                decisions.push({
                    mentionKey: mention.key,
                    namedEntityId: answer.choice,
                    confidence: answer.probabilities[answer.choice],
                })
            }
            return decisions
        })
    }
}
