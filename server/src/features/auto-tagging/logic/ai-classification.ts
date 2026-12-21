import { createOpenRouterChatModelConfig } from '~/utils/open-router-model-config'
import { getContentProcessingBillingContext } from '~/functions/utils/content-processing-billing-context'
import type {
    AutoTagClassificationInput,
    AutoTagClassificationResult,
    AutoTaggingChatRunner,
    AutoTaggingAiServiceInterface,
} from '../contracts'
import { parseAutoTaggingPayload } from '../utils/parse-classification'

const FALLBACK_MODEL = 'openai/gpt-5.6-luna'

export class AutoTaggingAiLogic implements AutoTaggingAiServiceInterface {
    constructor(
        private readonly deps: {
            runner: AutoTaggingChatRunner
            userId?: string
        },
    ) {}

    async classifyTags(
        input: AutoTagClassificationInput,
    ): Promise<AutoTagClassificationResult> {
        return Promise.all(
            input.tags.map(async (tag) => {
                const content = (
                    tag.contentContext ?? input.contentContext
                )?.trim()
                if (!content) {
                    throw new Error('Auto-tagging content context is required')
                }
                const { contentContext: _contentContext, ...rule } = tag
                const relevanceGrading = tag.relevanceRubric != null
                const result = await this.deps.runner.runChat({
                    model: createOpenRouterChatModelConfig(FALLBACK_MODEL, {
                        fallback: false,
                    }),
                    reasoningEffort: 'medium',
                    responseFormat: {
                        type: 'json_schema',
                        json_schema: {
                            name: relevanceGrading
                                ? 'view_relevance_evaluation'
                                : 'auto_tagging_rule_evaluation',
                            strict: true,
                            schema: {
                                type: 'object',
                                additionalProperties: false,
                                properties: relevanceGrading
                                    ? {
                                          taskId: { type: 'string' },
                                          ruleId: { type: 'string' },
                                          relevanceScore: {
                                              anyOf: [
                                                  {
                                                      type: 'integer',
                                                      minimum: 1,
                                                      maximum: 5,
                                                  },
                                                  { type: 'null' },
                                              ],
                                          },
                                          reason: {
                                              type: 'string',
                                              minLength: 1,
                                              maxLength: 300,
                                          },
                                      }
                                    : {
                                          confidence: {
                                              type: 'integer',
                                              minimum: 0,
                                              maximum: 100,
                                          },
                                          reason: { type: 'string' },
                                      },
                                required: relevanceGrading
                                    ? [
                                          'taskId',
                                          'ruleId',
                                          'relevanceScore',
                                          'reason',
                                      ]
                                    : ['confidence', 'reason'],
                            },
                        },
                    },
                    messages: [
                        {
                            role: 'system',
                            content: relevanceGrading
                                ? 'Grade the content against the supplied view goal and its complete five-level rubric. Copy taskId and ruleId exactly from the supplied rule. Return relevanceScore as null when the content is outside the explicit not-relevant boundary, otherwise return the single best integer score from 1 through 5. Return a concrete explanation of at most 300 characters. Do not invent criteria outside the supplied rubric.'
                                : 'Evaluate one user auto-tagging rule against saved content. Return only the requested JSON with exactly two values: confidence and reason. Confidence must be an integer percentage from 0 to 100 estimating how strongly the content matches the rule. Reason must concisely explain which details in the content make it relevant or irrelevant to the rule.',
                        },
                        {
                            role: 'user',
                            content: JSON.stringify({ content, rule }),
                        },
                    ],
                    billingContext: getContentProcessingBillingContext({
                        processingJobId: tag.taskId ?? crypto.randomUUID(),
                        userId: this.deps.userId,
                    }),
                })
                return parseAutoTaggingPayload({
                    content: result.content,
                    expectedTaskId: tag.taskId,
                    expectedRuleId: tag.ruleId,
                    usage: result.usage,
                    relevanceRubric: tag.relevanceRubric,
                })
            }),
        )
    }
}
