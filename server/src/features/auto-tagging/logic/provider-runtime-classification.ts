import type { AiRuntimeJsonObject } from '@app/common/features/ai-runtime'
import type { ProviderRuntimeTaskWorkflow } from '../../ai-runtime/types'
import {
    type AutoTagClassificationInput,
    type AutoTagClassificationResult,
    type AutoTaggingAiServiceInterface,
} from '../contracts'
import { parseAutoTaggingPayload } from '../utils/parse-classification'

function isRecord(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

export class ProviderRuntimeAutoTaggingLogic implements AutoTaggingAiServiceInterface {
    constructor(
        private readonly aiRuntimeWorkflow: ProviderRuntimeTaskWorkflow,
        private readonly userId: string,
        private readonly metadata?: AiRuntimeJsonObject,
    ) {}

    async classifyTags(
        input: AutoTagClassificationInput,
    ): Promise<AutoTagClassificationResult> {
        const classifyBatch = async (
            tags: AutoTagClassificationInput['tags'],
            relevanceGrading: boolean,
        ): Promise<AutoTagClassificationResult> => {
            if (tags.length === 0) return []
            const result =
                await this.aiRuntimeWorkflow.executeProviderRuntimeTask({
                    userId: this.userId,
                    taskKind: 'auto_tagging',
                    input: JSON.stringify({
                        contentContext: input.contentContext,
                        tags,
                    }),
                    metadata: this.metadata,
                    instructionProfile: relevanceGrading
                        ? {
                              id: 'view_relevance_classification',
                              version: '1',
                              instructions:
                                  'Grade every supplied item against its view goal and complete five-level rubric. Return a JSON object whose results array contains one result per item in the same order and copy its taskId and ruleId exactly. Use relevanceScore null when content is outside the explicit not-relevant boundary, otherwise use the single best integer from 1 through 5. Every reason must be concrete and at most 300 characters. Return no extra text.',
                          }
                        : {
                              id: 'auto_tagging_classification',
                              version: '5',
                              instructions:
                                  'Evaluate every supplied auto-tagging rule against its content. Return a JSON object whose results array contains one result for every rule in the same order as the supplied rules and no extra text. Every result must contain exactly two values: confidence and reason. Confidence must be an integer percentage from 0 through 100. Use 0 for not relevant, 1–20 for barely relevant, 21–40 for weakly relevant, 41–60 for moderately relevant, 61–80 for strongly relevant, and 81–100 for very strongly relevant. Reason must concisely explain which content details make it relevant or irrelevant to the rule.',
                          },
                    resultContract: {
                        type: 'json',
                        schemaName: relevanceGrading
                            ? 'view_relevance_results'
                            : 'auto_tagging_results',
                        schema: {
                            type: 'object',
                            additionalProperties: false,
                            properties: {
                                results: {
                                    type: 'array',
                                    items: {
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
                            required: ['results'],
                        },
                    },
                })
            const structuredResult = result.structuredResult
            if (
                !isRecord(structuredResult) ||
                !Array.isArray(structuredResult.results)
            ) {
                throw new Error(
                    'Provider-native auto-tagging returned invalid JSON',
                )
            }
            const results = structuredResult.results
            if (results.length !== tags.length) {
                throw new Error(
                    'Provider-native auto-tagging returned an unexpected result count',
                )
            }
            return tags.map((tag, index) => {
                const candidate = results[index]
                if (!isRecord(candidate)) {
                    throw new Error(
                        `Provider-native auto-tagging omitted rule ${tag.ruleId}`,
                    )
                }
                return parseAutoTaggingPayload({
                    content: JSON.stringify(candidate),
                    expectedTaskId: tag.taskId,
                    expectedRuleId: tag.ruleId,
                    relevanceRubric: tag.relevanceRubric,
                })
            })
        }

        const relevanceTags = input.tags.filter(
            (tag) => tag.relevanceRubric != null,
        )
        const genericTags = input.tags.filter(
            (tag) => tag.relevanceRubric == null,
        )
        const [relevanceResults, genericResults] = await Promise.all([
            classifyBatch(relevanceTags, true),
            classifyBatch(genericTags, false),
        ])
        let relevanceIndex = 0
        let genericIndex = 0
        return input.tags.map((tag) =>
            tag.relevanceRubric != null
                ? relevanceResults[relevanceIndex++]
                : genericResults[genericIndex++],
        )
    }
}
