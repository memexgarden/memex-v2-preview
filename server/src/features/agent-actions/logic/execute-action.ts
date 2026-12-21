import type {
    ExecuteMemexActionInput,
    ExecuteMemexActionOutput,
    MemexActionId,
} from '@app/common/features/agent-actions'
import { getMemexAction } from '@app/common/features/agent-actions'
import { PageInteractionsStorage } from '@app/common/features/page-interactions/storage'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { getSavedContentByUrl } from './get-saved-content-by-url'
import { ActionInputError } from './action-input-error'
import { ensureTagOnContents } from './ensure-tag-on-contents'
import { ensureTagInFolder } from './ensure-tag-in-folder'
import { listAvailableTags } from './tags'
import { AgentRuntimeActionsLogic } from './agent-runtime-actions-logic'
import {
    asRecord,
    invoke,
    requireUserId,
    buildCreateAnnotationSaveInput,
    getOptionalBoolean,
    getOptionalFiniteNumber,
    getOptionalString,
    getRequiredString,
} from './action-input'
import { executeTagAndViewAction } from './execute-tag-view-actions'

async function getSingleContentEntity(params: {
    deps: FunctionHandlerDeps
    input: Record<string, unknown>
    includeHtml?: boolean
    includeTranscript?: boolean
}): Promise<Record<string, unknown> | null> {
    const contentId = getRequiredString(
        params.input.contentId ?? params.input.contentEntityId,
        'contentId',
    )
    const entities = await invoke({
        deps: params.deps,
        name: 'get-content-entities',
        input: {
            contentIds: [contentId],
            ...(params.includeHtml ? { includeHtml: true } : {}),
            ...(params.includeTranscript ? { includeTranscript: true } : {}),
        },
    })
    return Array.isArray(entities) && entities.length > 0
        ? asRecord(entities[0])
        : null
}

async function getContentReferences(params: {
    deps: FunctionHandlerDeps
    input: Record<string, unknown>
}): Promise<Record<string, unknown>> {
    const contentId = getRequiredString(
        params.input.contentId ?? params.input.contentEntityId,
        'contentId',
    )
    return asRecord(
        await invoke({
            deps: params.deps,
            name: 'get-references-for-content-id',
            input: {
                ...params.input,
                contentId,
            },
        }),
    )
}

function requireSuccessfulSearch<T>(result: T, label: string): T {
    const error = asRecord(result).error
    if (typeof error === 'string' && error.trim()) {
        throw new Error(`${label} failed: ${error.trim()}`)
    }
    return result
}

async function executeHydrateReferences(params: {
    deps: FunctionHandlerDeps
    input: Record<string, unknown>
}): Promise<unknown> {
    const references = Array.isArray(params.input.references)
        ? params.input.references
        : []
    const hydrated = await Promise.all(
        references.map(async (reference) => {
            const item = asRecord(reference)
            const clientReferenceId =
                typeof item.clientReferenceId === 'string'
                    ? item.clientReferenceId
                    : crypto.randomUUID()
            if (
                item.kind === 'content_id' &&
                typeof item.contentId === 'string'
            ) {
                const entities = (await invoke({
                    deps: params.deps,
                    name: 'get-content-entities',
                    input: {
                        contentIds: [item.contentId],
                        includeHtml: item.includeHtml === true,
                        includeTranscript: true,
                    },
                })) as Array<{ id?: string }>
                return {
                    clientReferenceId,
                    kind: 'content_id',
                    status: 'resolved',
                    contentEntityId: entities[0]?.id ?? item.contentId,
                    contentEntity: entities[0],
                }
            }
            if (item.kind === 'url' && typeof item.url === 'string') {
                const saved = await invoke({
                    deps: params.deps,
                    name: 'save-content-by-url',
                    input: {
                        url: item.url,
                        title: item.title,
                        description: item.description,
                        html: item.html,
                        includeHtml: item.includeHtml === true,
                    },
                })
                const entity = asRecord(saved).entity as { id?: string }
                return {
                    clientReferenceId,
                    kind: 'url',
                    status: 'saved',
                    contentEntityId: entity?.id,
                    contentEntity: entity,
                }
            }
            if (item.kind === 'content_entity' && item.entity) {
                const saved = await invoke({
                    deps: params.deps,
                    name: 'save-content-entity',
                    input: { data: item.entity },
                })
                const entity = asRecord(saved).entity as { id?: string }
                return {
                    clientReferenceId,
                    kind: 'content_entity',
                    status: 'saved',
                    contentEntityId: entity?.id,
                    contentEntity: entity,
                }
            }
            return {
                clientReferenceId,
                kind: typeof item.kind === 'string' ? item.kind : 'unknown',
                status: 'failed',
                error: 'Unsupported reference input',
            }
        }),
    )
    return { references: hydrated }
}

export async function executeActionWorkflow(
    request: ExecuteMemexActionInput,
    deps: FunctionHandlerDeps,
): Promise<ExecuteMemexActionOutput> {
    if (deps.userId) {
        await deps.mcpRuntimeWorkflow
            .touchXSyncActivity(deps.userId)
            .catch(() => undefined)
    }
    requireUserId(deps)
    const actionId = request.actionId as MemexActionId
    getMemexAction(actionId)
    const input = asRecord(request.input)
    const complete = async (
        output: unknown,
    ): Promise<ExecuteMemexActionOutput> => ({
        status: 'completed',
        actionId,
        output,
    })

    switch (actionId) {
        case 'library.multi_search': {
            const queries = Array.isArray(input.queries) ? input.queries : []
            getRequiredString(input.iterationReason, 'iterationReason')
            if (queries.length < 2 || queries.length > 6) {
                throw new Error(
                    'library.multi_search requires between 2 and 6 queries per iteration',
                )
            }
            const queryInputs = queries.map((query, index) => {
                const queryInput =
                    typeof query === 'string' ? { query } : asRecord(query)
                getRequiredString(queryInput.query, `queries[${index}].query`)
                return queryInput
            })
            const queryKeys = queryInputs.map((query) =>
                JSON.stringify({
                    ...query,
                    query: (query.query as string).trim().toLowerCase(),
                }),
            )
            if (new Set(queryKeys).size !== queryKeys.length) {
                throw new Error(
                    'library.multi_search requires distinct queries per iteration',
                )
            }
            const createLightweightQueryInput = (
                query: Record<string, unknown>,
            ) => ({
                ...query,
                responseMode: 'lightweight',
                includeNotes: false,
                includeChunkContext: false,
            })
            return complete(
                await Promise.all(
                    queryInputs.map(async (query, index) => {
                        const lightweightQuery =
                            createLightweightQueryInput(query)
                        const result = await invoke({
                            deps,
                            name: 'search-content',
                            input: lightweightQuery,
                        })
                        return {
                            query: lightweightQuery,
                            result: requireSuccessfulSearch(
                                result,
                                `library.multi_search query ${index + 1}`,
                            ),
                        }
                    }),
                ),
            )
        }
        case 'library.search': {
            const result = await invoke({
                deps,
                name: 'search-content',
                input,
            })
            return complete(requireSuccessfulSearch(result, 'library.search'))
        }
        case 'library.get_saved_content_by_url':
            return complete(
                await getSavedContentByUrl(
                    {
                        url: getRequiredString(input.url, 'url'),
                        includePersonalAnnotations: getOptionalBoolean(
                            input.includePersonalAnnotations,
                            'includePersonalAnnotations',
                        ),
                        includeSharedAnnotations: getOptionalBoolean(
                            input.includeSharedAnnotations,
                            'includeSharedAnnotations',
                        ),
                    },
                    deps,
                ),
            )
        case 'library.inspect_contents': {
            const contentIds = Array.isArray(input.contentIds)
                ? input.contentIds.filter(
                      (contentId): contentId is string =>
                          typeof contentId === 'string' &&
                          contentId.trim().length > 0,
                  )
                : []
            if (contentIds.length === 0) {
                throw new Error(
                    'library.inspect_contents requires one or more contentIds',
                )
            }
            const referenceContext = asRecord(
                await invoke({
                    deps,
                    name: 'get-agent-reference-context',
                    input: { contentIds },
                }),
            )
            const sources = referenceContext.sources
            const annotations = referenceContext.annotations
            if (
                !Array.isArray(sources) ||
                sources.length === 0 ||
                !Array.isArray(annotations)
            ) {
                throw new Error(
                    'library.inspect_contents could not load complete stored content',
                )
            }
            return complete({
                sources,
                annotations,
            })
        }
        case 'library.get_entities':
            return complete(
                await invoke({
                    deps,
                    name: 'get-content-entities',
                    input: { includeTranscript: true, ...input },
                }),
            )
        case 'library.get_html':
        case 'library.get_pdf_document':
            return complete(
                await getSingleContentEntity({
                    deps,
                    input,
                    includeHtml: true,
                }),
            )
        case 'library.get_transcript':
            return complete(
                await getSingleContentEntity({
                    deps,
                    input,
                    includeTranscript: true,
                }),
            )
        case 'library.search_pdf':
            return complete(
                await invoke({
                    deps,
                    name: 'get-pdf-search-snippets',
                    input,
                }),
            )
        case 'library.list_content_tags': {
            const references = await getContentReferences({ deps, input })
            return complete({
                tags: Array.isArray(references.tagEntities)
                    ? references.tagEntities
                    : [],
            })
        }
        case 'library.hydrate_references':
            if (
                Array.isArray(input.references) &&
                input.references.some((reference) => {
                    const item = asRecord(reference)
                    return item.kind === 'url' || item.kind === 'content_entity'
                })
            ) {
                return {
                    status: 'approval_required',
                    actionId,
                    approval: {
                        operation: 'save_references',
                        references: input.references,
                    },
                }
            }
            return complete(await executeHydrateReferences({ deps, input }))
        case 'agent.request_input':
            return {
                status: 'input_required',
                actionId,
                question:
                    typeof input.question === 'string' ? input.question : '',
                ...(typeof input.reason === 'string'
                    ? { reason: input.reason }
                    : {}),
            }
        case 'agent.threads.list': {
            const offset =
                typeof input.cursor === 'string' && /^\d+$/.test(input.cursor)
                    ? Number(input.cursor)
                    : 0
            const limit = getOptionalFiniteNumber(input.limit, 'limit') ?? 100
            const threads = await new AgentRuntimeActionsLogic(
                deps,
            ).listThreads({
                query: getOptionalString(input.query, 'query'),
                referenceContentEntityId: getOptionalString(
                    input.referenceContentEntityId,
                    'referenceContentEntityId',
                ),
                viewIds: Array.isArray(input.viewIds)
                    ? input.viewIds.filter(
                          (id): id is string => typeof id === 'string',
                      )
                    : undefined,
                offset,
                limit,
            })
            return complete({
                threads,
                nextCursor:
                    threads.length === limit ? String(offset + limit) : null,
            })
        }
        case 'agent.threads.get':
            return complete(
                await new AgentRuntimeActionsLogic(deps).getThread(
                    getRequiredString(input.threadId, 'threadId'),
                ),
            )
        case 'agent.threads.list_references':
            return complete(
                await new AgentRuntimeActionsLogic(deps).listThreadReferences(
                    getRequiredString(input.threadId, 'threadId'),
                ),
            )
        case 'agent.threads.delete':
            return complete(
                await new AgentRuntimeActionsLogic(deps).deleteThread(
                    getRequiredString(input.threadId, 'threadId'),
                ),
            )
        case 'library.save_url':
            return complete(
                await invoke({ deps, name: 'save-content-by-url', input }),
            )
        case 'library.save_entity':
            return complete(
                await invoke({ deps, name: 'save-content-entity', input }),
            )
        case 'annotations.create':
            return complete(
                await invoke({
                    deps,
                    name: 'save-content-entity',
                    input: buildCreateAnnotationSaveInput(input),
                }),
            )
        case 'annotations.list_for_content': {
            const references = await getContentReferences({ deps, input })
            const contentEntities = Array.isArray(references.contentEntities)
                ? references.contentEntities
                : []
            return complete({
                annotations: contentEntities.filter(
                    (entity) => asRecord(entity).type === 'annotation',
                ),
                tagEntities: Array.isArray(references.tagEntities)
                    ? references.tagEntities
                    : [],
                sharedNoteSources: Array.isArray(references.sharedNoteSources)
                    ? references.sharedNoteSources
                    : [],
                relationshipCountsByContentEntityId:
                    references.relationshipCountsByContentEntityId ?? {},
                referencesByContentEntityId:
                    references.referencesByContentEntityId ?? {},
            })
        }
        case 'profile.get':
            return complete(
                await invoke({
                    deps,
                    name: 'get-user-profiles-by-ids',
                    input: { userIds: [requireUserId(deps)] },
                }),
            )
        case 'profile.update':
            return complete(
                await invoke({
                    deps,
                    name: 'update-user-profile',
                    input,
                }),
            )
        case 'sharing.create_link':
            return complete(
                await invoke({
                    deps,
                    name: 'ensure-shared-library-entry-link',
                    input,
                }),
            )
        case 'sharing.list_links':
            return complete(
                await invoke({
                    deps,
                    name: 'list-shared-library-entry-links',
                    input,
                }),
            )
        case 'sharing.update_visited_link':
            return complete(
                await invoke({
                    deps,
                    name: 'update-visited-shared-search-link-alias',
                    input,
                }),
            )
        case 'sharing.delete_visited_link':
            return complete(
                await invoke({
                    deps,
                    name: 'delete-visited-shared-search-link',
                    input,
                }),
            )
        default:
            return complete(
                await executeTagAndViewAction({ actionId, input, deps }),
            )
    }
}
