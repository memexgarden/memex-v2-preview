import { Effect } from 'effect'
import { runBoundaryEffect } from '~/features/core/handlers/handler-effect'
import type { BackendSentryServiceInterface } from '~/features/error-handling/types'
import { getContentProcessingBillingContext } from '~/functions/utils/content-processing-billing-context'
import type { OpenRouterServiceInterface } from '~/features/open-router/types'
import { JevEvaluationLogic } from '../../typesafe'
import type {
    TypeSafeQuestions,
    TypeSafeServiceInterface,
} from '../../typesafe/services/types'
import type {
    AutoTagClassificationInput,
    AutoTagClassificationResult,
    AutoTaggingAiServiceInterface,
} from '../contracts'
import { confidenceBandFromPercentage } from '../utils/confidence-band'
import { AutoTaggingAiLogic } from './ai-classification'

export class JevAutoTaggingLogic implements AutoTaggingAiServiceInterface {
    private readonly fallback: AutoTaggingAiLogic

    constructor(
        private readonly deps: {
            openRouter: OpenRouterServiceInterface
            typeSafe: TypeSafeServiceInterface
            backendSentry: BackendSentryServiceInterface
            userId: string
        },
    ) {
        this.fallback = new AutoTaggingAiLogic({
            runner: {
                runChat: (options) => this.deps.openRouter.chat(options),
            },
            userId: this.deps.userId,
        })
    }

    classifyTags(
        input: AutoTagClassificationInput,
    ): Promise<AutoTagClassificationResult> {
        return runBoundaryEffect(this.classifyTagsEffect(input))
    }

    private classifyTagsEffect(
        input: AutoTagClassificationInput,
    ): Effect.Effect<AutoTagClassificationResult, unknown> {
        return Effect.forEach(
            input.tags,
            (tag) =>
                Effect.gen({ self: this }, function* () {
                    const content = (
                        tag.contentContext ?? input.contentContext
                    )?.trim()
                    if (!content) {
                        return yield* Effect.fail(
                            new Error(
                                'Auto-tagging content context is required',
                            ),
                        )
                    }

                    return yield* this.classifyWithJev(tag, content).pipe(
                        Effect.catch((error) => {
                            this.deps.backendSentry.captureException(error, {
                                context:
                                    'auto-tagging:jev-classification-failed',
                                extras: {
                                    userId: this.deps.userId,
                                    taskId: tag.taskId,
                                    ruleId: tag.ruleId,
                                },
                            })

                            return Effect.tryPromise({
                                try: () =>
                                    this.fallback.classifyTags({
                                        contentContext: content,
                                        tags: [tag],
                                    }),
                                catch: (fallbackError) => fallbackError,
                            }).pipe(
                                Effect.flatMap(([result]) =>
                                    result
                                        ? Effect.succeed(result)
                                        : Effect.fail(
                                              new Error(
                                                  'GPT fallback returned no auto-tagging result',
                                              ),
                                          ),
                                ),
                                Effect.tapError((fallbackError) =>
                                    Effect.sync(() => {
                                        this.deps.backendSentry.captureException(
                                            fallbackError,
                                            {
                                                context:
                                                    'auto-tagging:gpt-fallback-failed',
                                                extras: {
                                                    userId: this.deps.userId,
                                                    taskId: tag.taskId,
                                                    ruleId: tag.ruleId,
                                                },
                                            },
                                        )
                                    }),
                                ),
                            )
                        }),
                    )
                }),
            { concurrency: 'unbounded' },
        )
    }

    private classifyWithJev(
        tag: AutoTagClassificationInput['tags'][number],
        content: string,
    ): Effect.Effect<AutoTagClassificationResult[number], unknown> {
        return Effect.gen({ self: this }, function* () {
            const rubric = tag.relevanceRubric
            const criteria: Record<string, string> = rubric
                ? { not_relevant: rubric.notRelevantDescription }
                : {
                      apply: `Apply the "${tag.tagName}" tag when the saved content satisfies the supplied rule.`,
                      not_relevant:
                          'Do not apply the tag when the saved content does not satisfy the rule.',
                  }
            if (rubric) {
                for (const level of rubric.levels) {
                    criteria[`score_${level.score}`] =
                        `${level.label}: ${level.description}`
                }
            }

            const questions: TypeSafeQuestions = {
                classification: {
                    type: 'choice',
                    instructions: rubric
                        ? 'Choose not_relevant when the content is outside the rubric boundary. Otherwise choose exactly one of the five rubric levels that best describes the content.'
                        : 'Decide whether the saved content satisfies the supplied auto-tagging rule. Choose apply only when it matches; otherwise choose not_relevant.',
                    criteria,
                },
            }
            const billingContext = getContentProcessingBillingContext({
                processingJobId: tag.taskId ?? crypto.randomUUID(),
                userId: this.deps.userId,
            })
            const jev = new JevEvaluationLogic({
                openRouter: this.deps.openRouter,
                typeSafe: this.deps.typeSafe,
                backendSentry: this.deps.backendSentry,
            })
            const evaluation = yield* jev.evaluate(
                {
                    model: 'jev-latest',
                    state: JSON.stringify({
                        content,
                        rule: {
                            tagName: tag.tagName,
                            prompt: tag.prompt,
                            relevanceRubric: rubric ?? null,
                        },
                    }),
                    questions,
                },
                billingContext,
            )
            const answer = evaluation.answers.classification
            if (answer.type !== 'choice') {
                return yield* Effect.fail(
                    new Error('Jev returned an invalid auto-tagging response'),
                )
            }

            const confidence = confidenceBandFromPercentage(
                answer.confidence * 100,
            )
            const selectedRubricLevel = rubric?.levels.find(
                (level) => `score_${level.score}` === answer.choice,
            )
            if (
                (rubric &&
                    answer.choice !== 'not_relevant' &&
                    selectedRubricLevel == null) ||
                (!rubric &&
                    answer.choice !== 'apply' &&
                    answer.choice !== 'not_relevant')
            ) {
                return yield* Effect.fail(
                    new Error('Jev returned an unknown auto-tagging choice'),
                )
            }

            const isRelevant = rubric
                ? selectedRubricLevel != null
                : answer.choice === 'apply'
            const shouldApply = isRelevant && confidence > 0
            const reason = selectedRubricLevel
                ? `Jev selected rubric score ${selectedRubricLevel.score} (${selectedRubricLevel.label}) at confidence band ${confidence}/5.`
                : `Jev selected ${isRelevant ? 'a rule match' : 'not relevant'} at confidence band ${confidence}/5.`

            return {
                taskId: tag.taskId,
                ruleId: tag.ruleId,
                shouldApply,
                confidence,
                ...(selectedRubricLevel
                    ? { relevanceScore: selectedRubricLevel.score }
                    : {}),
                reason,
            }
        })
    }
}
