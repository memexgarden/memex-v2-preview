import { isAiProviderGatewayErrorCode } from '@app/common/features/entitlements/ai-billing'
import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../core/logic/types'
import type { SearchRerankCandidateSummary } from './types'
import { toRerankPromptCandidates } from './rerank-prompt-candidates'
import { createProviderRuntimeModelSelectionValue } from '@app/common/features/ai-runtime/model-selection'
import {
    AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
    AIProviderConnectionRequiredError,
    isAIProviderConnectionRequiredError,
    type AiRuntimeConnection,
    type AiRuntimeModel,
    type AiRuntimeProvider,
} from '@app/common/features/ai-runtime'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { createOpenRouterChatModelConfig } from '../../../utils/open-router-model-config'

export const MAX_RERANK_WINDOW = 100
const RERANK_TIMEOUT_MS = 10_000
const OPENROUTER_RERANK_MODEL = 'qwen/qwen3.7-flash'
const OPENROUTER_RERANK_FALLBACK_MODEL = 'qwen/qwen3.5-flash-02-23'

export type SearchRerankProfile = 'default' | 'source-discovery'

export type SearchRerankModelSelection =
    | {
          source: 'provider'
          model: string
          provider: AiRuntimeProvider
      }
    | {
          source: 'openrouter'
          model:
              | typeof OPENROUTER_RERANK_MODEL
              | typeof OPENROUTER_RERANK_FALLBACK_MODEL
      }

type SearchRerankRequest = Pick<FunctionHandlerDeps, 'request' | 'userId'>

type SearchRerankLogicDeps = BackendLogicProps<
    never,
    'backendSentry' | 'logger' | 'openRouter' | 'providerRuntime'
> & {
    aiBillingWorkflow: FunctionHandlerDeps['aiBillingWorkflow']
    executeProviderRuntimeTask: FunctionHandlerDeps['searchRuntimeWorkflow']['executeProviderRuntimeTask']
}

export type SearchRerankDeps = SearchRerankRequest & {
    searchWorkflow: Pick<
        FunctionHandlerDeps['searchWorkflow'],
        'rerankCandidates' | 'rerankJev'
    >
    services: Pick<
        FunctionHandlerDeps['services'],
        'backendSentry' | 'logger' | 'typeSafe' | 'openRouter'
    >
    storage: {
        pageInteractions: Pick<
            FunctionHandlerDeps['storage']['pageInteractions'],
            'getSearchChunkMatchContexts'
        >
    }
    aiBillingWorkflow: FunctionHandlerDeps['aiBillingWorkflow']
}

const SEARCH_RERANK_SYSTEM_PROMPTS: Record<SearchRerankProfile, string> = {
    default:
        'Preserve the full meaning of the request: named entities, their established aliases, actions, relationships, and distinguishing details. Prefer a candidate matching both the specific subject and the requested claim over one that only repeats broad topic words. Exact wording alone does not establish relevance, and recollection language does not make the subject less important. ' +
        'You are a search reranking engine. Rank candidates by relevance to the original query. Use each candidate evidence chunks as the primary signal, especially chunks marked matched. The evidence may be only a snippet of the full content, so judge whether the candidate is topically and directionally useful for the query rather than making a final answer-quality decision from the snippet alone. Use entitySearchableText only as lower-priority background for candidates that already have evidence chunks, and never let a broad entity summary override weak matched chunk evidence. Use fallbackSearchableText only when evidence is empty. For memory-style queries such as "my note", "saved highlight", "the post where", "that thing about", or "not the video itself", prefer the specific saved item or user note being asked for over a generic source document that only shares the broad topic.',
    'source-discovery':
        'You are reranking channels, publications, and feed sources that a user could follow for ongoing coverage of the original query. Rank by how likely each source is to talk about the topic meaningfully and repeatedly, not only by whether its title or description repeats the exact query words. Infer credible topical fit from the source identity, stated domain, author or publisher expertise, description, and semantically adjacent subjects. Prefer a source with a specific direct or adjacent relationship to the topic over a generic broad source. A candidate is not relevant merely because it could conceivably mention the topic once. Treat evidence chunks, entitySearchableText, and fallbackSearchableText as descriptions of the source and its likely editorial coverage rather than requiring literal keyword matches.',
}

// The provider model catalogs expose availability but not price. These are the
// providers' low-latency, low-cost model tiers, in reranking preference order.
const RERANK_LOW_COST_MODEL_MARKERS: Record<
    AiRuntimeProvider,
    readonly string[]
> = {
    codex: ['luna', 'nano', 'mini'],
    claude: ['haiku'],
    grok: ['fast', 'grok-4.3'],
    muse: [],
    kimi: ['flash', 'lite', 'mini'],
    qwen: ['flash', 'lite', 'mini'],
    openrouter: [],
}

function getLowCostRerankModelRank(
    provider: AiRuntimeProvider,
    model: AiRuntimeModel,
): number | undefined {
    const modelIdentifier = `${model.id} ${model.name}`.toLowerCase()
    const rank = RERANK_LOW_COST_MODEL_MARKERS[provider].findIndex((marker) =>
        modelIdentifier.includes(marker),
    )
    return rank === -1 ? undefined : rank
}

function selectLowCostRerankModel(
    connection: AiRuntimeConnection,
    models: AiRuntimeModel[],
): string | undefined {
    return models
        .filter(
            (model) =>
                model.provider === connection.provider &&
                !model.usesProviderAccountDefault &&
                model.id !== AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
        )
        .flatMap((model) => {
            const rank = getLowCostRerankModelRank(connection.provider, model)
            return rank == null ? [] : [{ model, rank }]
        })
        .sort(
            (left, right) =>
                left.rank - right.rank ||
                left.model.id.localeCompare(right.model.id),
        )[0]?.model.id
}

async function resolveProviderRerankModel(
    deps: Pick<SearchRerankRequest, 'userId'> &
        Pick<SearchRerankLogicDeps, 'services'>,
): Promise<
    Extract<SearchRerankModelSelection, { source: 'provider' }> | undefined
> {
    const providerRuntime = deps.services.providerRuntime
    if (!deps.userId || !providerRuntime?.listConnectionModelsForUser) {
        return undefined
    }

    const { connection } = await providerRuntime.resolveTaskSelectionForUser({
        userId: deps.userId,
        taskKind: 'chat',
    })

    const model = selectLowCostRerankModel(
        connection,
        await providerRuntime.listConnectionModelsForUser({
            userId: deps.userId,
            connectionId: connection.id,
        }),
    )
    return model
        ? {
              source: 'provider',
              model,
              provider: connection.provider,
          }
        : undefined
}

export function isAiBillingError(error: unknown): boolean {
    return Boolean(
        error &&
        typeof error === 'object' &&
        'errorCode' in error &&
        isAiProviderGatewayErrorCode(error.errorCode),
    )
}

function parseRerankIds(payload: string): string[] | null {
    try {
        const parsed = JSON.parse(payload) as { rankedIds?: unknown }
        if (!Array.isArray(parsed.rankedIds)) {
            return null
        }

        return parsed.rankedIds.filter(
            (id): id is string => typeof id === 'string',
        )
    } catch {
        return null
    }
}

function applyRerankIdOrder(
    candidateIds: string[],
    rankedIds: string[],
    appendMissingCandidates = true,
): string[] {
    const candidateIdSet = new Set(candidateIds)
    const seen = new Set<string>()
    const orderedIds: string[] = []

    for (const id of rankedIds) {
        if (seen.has(id) || !candidateIdSet.has(id)) {
            continue
        }
        orderedIds.push(id)
        seen.add(id)
    }

    if (appendMissingCandidates) {
        for (const id of candidateIds) {
            if (seen.has(id)) {
                continue
            }
            orderedIds.push(id)
        }
    }

    return orderedIds
}

export class SearchRerankLogic extends Logic<SearchRerankLogicDeps, object> {
    constructor(deps: SearchRerankLogicDeps) {
        super({ deps, initialState: {} })
    }

    async rerankCandidates(
        params: SearchRerankRequest & {
            query: string
            candidates: SearchRerankCandidateSummary[]
            rerankProfile?: SearchRerankProfile
            rerankModelSelection?: SearchRerankModelSelection
            maxRankedIds?: number
        },
    ): Promise<
        | {
              status: 'applied'
              rankedIds: string[]
              rerankModelSelection: SearchRerankModelSelection
          }
        | {
              status: 'invalid_response'
              rankedIds: string[]
              rerankModelSelection: SearchRerankModelSelection
          }
    > {
        const candidateIds = params.candidates.map((candidate) => candidate.id)
        const maxRankedIds =
            params.maxRankedIds == null
                ? undefined
                : Math.min(
                      Math.max(1, Math.trunc(params.maxRankedIds)),
                      candidateIds.length,
                  )
        const promptCandidates = toRerankPromptCandidates(params.candidates)
        const originalCandidateIdByPromptId = new Map(
            promptCandidates.map((candidate, index) => [
                candidate.id,
                candidateIds[index],
            ]),
        )
        const resultInstructions =
            maxRankedIds == null
                ? 'Return every candidate id exactly once in best-first order, keeping weak candidates near the end.'
                : `Return at most the ${maxRankedIds} most relevant candidate ids in best-first order. Omit only candidates that are entirely unrelated to the original query. Return an empty rankedIds array when every candidate is entirely unrelated.`
        const namedEntityInstructions = params.candidates.some((candidate) =>
            candidate.evidence.some(
                (evidence) => (evidence.namedEntityEvidence?.length ?? 0) > 0,
            ),
        )
            ? 'The namedEntityEvidence field records identity evidence for a particular entity and passage. Association direct means the passage has an indexed mention; page means only its source content is associated with the entity and does not prove this passage mentions or discusses it. Use the actual passage and any witness context to judge relevance. Confidence and certainty describe identity evidence, not answer quality; similarity is a retrieval signal. Role subject identifies the requested subject, reference identifies a contextual or comparison reference that is not independently required in every result, and excluded identifies a query exclusion that must never earn a positive identity bonus. Interpret references and exclusions in the full original query; an incidental mention alone does not establish that a result is about an excluded subject. Repeated aliases or records do not supply independent relevance evidence. '
            : ''
        const rerankInstructions = `${SEARCH_RERANK_SYSTEM_PROMPTS[params.rerankProfile ?? 'default']} ${namedEntityInstructions}For remembered or paraphrased content, rank the relationship and meaning, not literal word overlap: customers and users, or writing and communicating, can express the same intent. Respect explicit quotes and exclusions. Retrieval date filters have already been applied; do not infer save dates from dates mentioned in the content. ${resultInstructions} Return only valid JSON in the format {"rankedIds":["id1","id2"]}. Copy candidate ids exactly and do not include explanations.`
        const rerankInput = `Original query:\n${params.query}\n\nCandidates:\n${JSON.stringify(promptCandidates)}`
        const controller = new AbortController()
        const timeoutId = setTimeout(
            () => controller.abort(),
            params.candidates.length > 30
                ? RERANK_TIMEOUT_MS * 2
                : RERANK_TIMEOUT_MS,
        )
        try {
            if (!params.userId) {
                throw new Error(
                    'Search reranking requires an authenticated user',
                )
            }
            const userId = params.userId
            const executeProviderRerank = async (
                rerankModelSelection: Extract<
                    SearchRerankModelSelection,
                    { source: 'provider' }
                >,
            ): Promise<string> => {
                const result = await this.deps.executeProviderRuntimeTask({
                    userId,
                    taskKind: 'chat',
                    input: rerankInput,
                    instructionProfile: {
                        id: `search_rerank_${params.rerankProfile ?? 'default'}`,
                        version: '1',
                        instructions: rerankInstructions,
                    },
                    resultContract: {
                        type: 'json',
                        schemaName: 'search_rerank',
                        schema: {
                            type: 'object',
                            additionalProperties: false,
                            properties: {
                                rankedIds: {
                                    type: 'array',
                                    items: { type: 'string' },
                                },
                            },
                            required: ['rankedIds'],
                        },
                    },
                    signal: controller.signal,
                    metadata: {
                        source: 'search_rerank',
                        model: createProviderRuntimeModelSelectionValue(
                            rerankModelSelection.provider,
                            rerankModelSelection.model,
                        ),
                        thinkingLevel: 'none',
                    },
                })
                return JSON.stringify(result.structuredResult)
            }

            const executeOpenRouterRerank = async (
                rerankModelSelection: Extract<
                    SearchRerankModelSelection,
                    { source: 'openrouter' }
                >,
            ): Promise<string> => {
                const result = await this.deps.services.openRouter.chat({
                    model: createOpenRouterChatModelConfig(
                        rerankModelSelection.model,
                        { fallback: false },
                    ),
                    messages: [
                        {
                            role: 'system',
                            content: rerankInstructions,
                        },
                        {
                            role: 'user',
                            content: rerankInput,
                        },
                    ],
                    provider: {
                        allow_fallbacks: false,
                        require_parameters: true,
                    },
                    signal: controller.signal,
                    reasoning: false,
                    disableFallback: true,
                    temperature: 0,
                    maxTokens: 1_200,
                    responseFormat: { type: 'json_object' },
                    billingContext:
                        this.deps.aiBillingWorkflow.getRequestUserActionBillingContext(
                            {
                                request: params.request,
                                userId,
                            },
                        ),
                })
                return result.content
            }

            const executeOpenRouterRerankWithModelFallback = async (
                rerankModelSelection: Extract<
                    SearchRerankModelSelection,
                    { source: 'openrouter' }
                >,
            ): Promise<{
                result: string
                rerankModelSelection: Extract<
                    SearchRerankModelSelection,
                    { source: 'openrouter' }
                >
            }> => {
                try {
                    return {
                        result: await executeOpenRouterRerank(
                            rerankModelSelection,
                        ),
                        rerankModelSelection,
                    }
                } catch (error) {
                    if (
                        rerankModelSelection.model ===
                        OPENROUTER_RERANK_FALLBACK_MODEL
                    ) {
                        throw error
                    }
                    const fallbackSelection: Extract<
                        SearchRerankModelSelection,
                        { source: 'openrouter' }
                    > = {
                        source: 'openrouter',
                        model: OPENROUTER_RERANK_FALLBACK_MODEL,
                    }
                    this.deps.services.backendSentry.captureException(error, {
                        context: 'search:rerank-openrouter-model-fallback',
                        extras: {
                            primaryModel: rerankModelSelection.model,
                            fallbackModel: fallbackSelection.model,
                        },
                    })
                    return {
                        result: await executeOpenRouterRerank(
                            fallbackSelection,
                        ),
                        rerankModelSelection: fallbackSelection,
                    }
                }
            }

            let rerankModelSelection = params.rerankModelSelection
            if (!rerankModelSelection) {
                try {
                    rerankModelSelection = await resolveProviderRerankModel({
                        services: this.deps.services,
                        userId: params.userId,
                    })
                } catch (error) {
                    if (isAIProviderConnectionRequiredError(error)) {
                        throw error
                    }
                    this.deps.services.backendSentry.captureException(error, {
                        context:
                            'search:rerank-provider-model-resolution-openrouter-fallback',
                    })
                }
            }
            rerankModelSelection ??= {
                source: 'openrouter',
                model: OPENROUTER_RERANK_MODEL,
            }
            let result = ''
            if (rerankModelSelection.source === 'provider') {
                try {
                    result = await executeProviderRerank(rerankModelSelection)
                } catch (error) {
                    if (isAIProviderConnectionRequiredError(error)) {
                        throw new AIProviderConnectionRequiredError(
                            error instanceof Error ? error.message : undefined,
                            rerankModelSelection.provider,
                        )
                    }
                    this.deps.services.backendSentry.captureException(error, {
                        context:
                            'search:rerank-provider-to-openrouter-fallback',
                        extras: {
                            provider: rerankModelSelection.provider,
                            providerModel: rerankModelSelection.model,
                            openRouterModel: OPENROUTER_RERANK_MODEL,
                        },
                    })
                    rerankModelSelection = {
                        source: 'openrouter',
                        model: OPENROUTER_RERANK_MODEL,
                    }
                }
            }
            if (rerankModelSelection.source === 'openrouter') {
                const openRouterResult =
                    await executeOpenRouterRerankWithModelFallback(
                        rerankModelSelection,
                    )
                result = openRouterResult.result
                rerankModelSelection = openRouterResult.rerankModelSelection
            }

            let rankedIds = parseRerankIds(result)
            if (
                rankedIds == null &&
                rerankModelSelection.source === 'provider'
            ) {
                this.deps.services.backendSentry.captureException(
                    new Error(
                        'Search rerank provider returned an invalid response',
                    ),
                    {
                        context:
                            'search:rerank-provider-to-openrouter-invalid-response-fallback',
                        extras: {
                            provider: rerankModelSelection.provider,
                            providerModel: rerankModelSelection.model,
                            openRouterModel: OPENROUTER_RERANK_MODEL,
                        },
                    },
                )
                const openRouterResult =
                    await executeOpenRouterRerankWithModelFallback({
                        source: 'openrouter',
                        model: OPENROUTER_RERANK_MODEL,
                    })
                rerankModelSelection = openRouterResult.rerankModelSelection
                rankedIds = parseRerankIds(openRouterResult.result)
            }
            if (
                rankedIds == null &&
                rerankModelSelection.source === 'openrouter' &&
                rerankModelSelection.model === OPENROUTER_RERANK_MODEL
            ) {
                this.deps.services.backendSentry.captureException(
                    new Error(
                        'OpenRouter rerank model returned an invalid response',
                    ),
                    {
                        context:
                            'search:rerank-openrouter-invalid-response-model-fallback',
                        extras: {
                            primaryModel: rerankModelSelection.model,
                            fallbackModel: OPENROUTER_RERANK_FALLBACK_MODEL,
                        },
                    },
                )
                rerankModelSelection = {
                    source: 'openrouter',
                    model: OPENROUTER_RERANK_FALLBACK_MODEL,
                }
                rankedIds = parseRerankIds(
                    await executeOpenRouterRerank(rerankModelSelection),
                )
            }
            if (rankedIds == null) {
                return {
                    status: 'invalid_response',
                    rankedIds: candidateIds,
                    rerankModelSelection,
                }
            }

            const mappedRankedIds = rankedIds.flatMap((id) => {
                const candidateId = originalCandidateIdByPromptId.get(id)
                return candidateId == null ? [] : [candidateId]
            })
            if (
                maxRankedIds != null &&
                rankedIds.length > 0 &&
                mappedRankedIds.length === 0
            ) {
                return {
                    status: 'invalid_response',
                    rankedIds: candidateIds,
                    rerankModelSelection,
                }
            }

            return {
                status: 'applied',
                rankedIds: applyRerankIdOrder(
                    candidateIds,
                    mappedRankedIds,
                    maxRankedIds == null,
                ).slice(0, maxRankedIds),
                rerankModelSelection,
            }
        } finally {
            clearTimeout(timeoutId)
        }
    }
}
