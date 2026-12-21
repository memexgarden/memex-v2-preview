import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { z, type ZodRawShape } from 'zod'
import {
    compileMemexMcpTarget,
    getMemexAction,
    getMemexActionApprovalMode,
    getMemexActionPurpose,
    getMemexRuntimeMcpToolDefinitions,
    listMemexRuntimeMcpTools,
    MCP_PURPOSE_DISCOVERY_TOOL,
    MEMEX_ACTION_CATALOG,
    MEMEX_ACTION_PURPOSES,
} from '@app/common/features/agent-actions'
import type {
    MemexActionExecutor,
    MemexActionExecutorRegistry,
    MemexActionDefinition,
    MemexActionId,
    MemexActionPurposeDefinition,
} from '@app/common/features/agent-actions'
import type {
    ExecuteMemexActionInput,
    ExecuteMemexActionOutput,
} from '@app/common/features/agent-actions'
import { AI_RUNTIME_UNTRUSTED_SOURCE_INSTRUCTION } from '@app/common/features/ai-runtime/citations'
import {
    AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY,
    AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
    type AiRuntimeSourceRegistrationEnvelope,
} from '@app/common/features/ai-runtime/sources'
import type {
    AgentSource,
    AgentSourceAnnotation,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    CloudFunctionMap,
    CloudFunctionName,
} from '@app/common/features/cloud-functions/services/types'
import { PERSISTED_CONTENT_ENTITY_TYPES } from '@app/common/features/page-interactions/content-entity-types'
import type { FunctionHandlerDeps } from '../../functions/types'
import { getErrorMessage } from '../../functions/utils/error-message'
import type { ensureTagOnContents } from '../agent-actions/logic/ensure-tag-on-contents'
import { buildApiSharingLinkResponse } from './sharing-link-response'

type McpToolActivity = {
    status: 'completed' | 'incomplete'
    summary: string
}

type CompletedMemexActionOutput = Extract<
    ExecuteMemexActionOutput,
    { status: 'completed' }
>

type SharingLinkAccess = 'view' | 'collaborate'

type McpRuntimeContext = {
    userDeps: FunctionHandlerDeps
    grantedScopes?: readonly string[]
    enforceScopes: boolean
    authType?: 'session' | 'oauth' | 'apiKey' | 'runtime'
    oauthClientId?: string
    runtimeExecutionId?: string
    sourceProtocolVersion?: typeof AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION
}

type McpToolDefinition = {
    name: string
    title: string
    description: string
    annotations: {
        readOnlyHint: boolean
        destructiveHint: boolean
    }
    inputSchema: ZodRawShape
    order: number
    execute: (args: Record<string, unknown>) => Promise<McpToolResponse>
}

type McpActionRuntimeAdapter = (
    args: Record<string, unknown>,
    context: McpRuntimeContext,
) => Promise<McpToolResponse>

type McpToolResponse = ReturnType<typeof buildMcpResponse>

function buildMcpResponse(
    payload: unknown,
    activity?: McpToolActivity,
    serializedText?: string,
    privateMeta?: Record<string, unknown>,
) {
    if (activity?.status === 'incomplete') {
        throw new Error(activity.summary)
    }
    const structuredContent =
        typeof payload === 'object' && payload !== null
            ? (payload as Record<string, unknown>)
            : {}
    const toolResult = activity
        ? { ...structuredContent, activity }
        : structuredContent

    return {
        content: [
            {
                type: 'text' as const,
                text:
                    serializedText ??
                    (activity
                        ? `${activity.summary}\n\nStructured result:\n${JSON.stringify(toolResult)}`
                        : JSON.stringify(toolResult)),
            },
        ],
        structuredContent: toolResult,
        ...(privateMeta ? { _meta: privateMeta } : {}),
    }
}

/** Adds a sibling notice so IDs, URLs and the output contract stay untouched. */
function labelUntrustedContent<T extends object>(payload: T) {
    return {
        untrustedContentNotice: AI_RUNTIME_UNTRUSTED_SOURCE_INSTRUCTION,
        ...payload,
    }
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

type SourceBearingPayload = {
    output: Record<string, unknown>
    sources: AgentSource[]
    annotations: AgentSourceAnnotation[]
}

function getSourceBearingPayload(params: {
    action: MemexActionDefinition
    result: ExecuteMemexActionOutput
}): SourceBearingPayload | null {
    const projection = params.action.sourceProjection
    if (!projection) {
        return null
    }
    if (params.result.status !== 'completed') {
        throw new Error(
            `${params.action.id} did not complete its full-content fetch`,
        )
    }
    const output = params.result.output
    if (!isObjectRecord(output)) {
        throw new Error(`${params.action.id} returned an invalid source result`)
    }
    const sources = output[projection.sourcesField]
    const annotations = output[projection.annotationsField]
    if (projection.foundField && output[projection.foundField] === false) {
        if (
            !Array.isArray(sources) ||
            sources.length !== 0 ||
            !Array.isArray(annotations) ||
            annotations.length !== 0
        ) {
            throw new Error(
                `${params.action.id} returned an invalid not-found result`,
            )
        }
        return { output, sources: [], annotations: [] }
    }
    if (
        !Array.isArray(sources) ||
        sources.length === 0 ||
        !Array.isArray(annotations)
    ) {
        throw new Error(`${params.action.id} returned no citable sources`)
    }
    const sourceContentEntityIds = new Set<string>()
    for (const source of sources) {
        if (
            !isObjectRecord(source) ||
            typeof source.contentEntityId !== 'string' ||
            typeof source.title !== 'string' ||
            typeof source.url !== 'string' ||
            !Array.isArray(source.chunks) ||
            source.chunks.length === 0
        ) {
            throw new Error(
                `${params.action.id} returned a malformed citable source`,
            )
        }
        sourceContentEntityIds.add(source.contentEntityId)
        for (const chunk of source.chunks) {
            if (
                !isObjectRecord(chunk) ||
                typeof chunk.contentEntityId !== 'string' ||
                typeof chunk.text !== 'string' ||
                typeof chunk.url !== 'string'
            ) {
                throw new Error(
                    `${params.action.id} returned a malformed citable chunk`,
                )
            }
        }
    }
    for (const annotation of annotations) {
        if (
            !isObjectRecord(annotation) ||
            typeof annotation.contentEntityId !== 'string' ||
            typeof annotation.sourceContentEntityId !== 'string' ||
            typeof annotation.text !== 'string' ||
            !sourceContentEntityIds.has(annotation.sourceContentEntityId)
        ) {
            throw new Error(
                `${params.action.id} returned a malformed source annotation`,
            )
        }
    }
    return {
        output,
        sources: sources as AgentSource[],
        annotations: annotations as AgentSourceAnnotation[],
    }
}

function buildSourceRegistrationEnvelope(params: {
    action: MemexActionDefinition
    result: CompletedMemexActionOutput
    payload: SourceBearingPayload
}): AiRuntimeSourceRegistrationEnvelope {
    const output = params.result.output
    if (!isObjectRecord(output) || !params.action.sourceProjection) {
        throw new Error(`${params.action.id} returned an invalid source result`)
    }
    const processingRequestIdField =
        params.action.sourceProjection.contentProcessingRequestIdField
    const processingRequestId = processingRequestIdField
        ? output[processingRequestIdField]
        : undefined
    if (
        processingRequestId !== undefined &&
        (typeof processingRequestId !== 'string' || !processingRequestId.trim())
    ) {
        throw new Error(
            `${params.action.id} returned an invalid content-processing request ID`,
        )
    }

    return {
        version: AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
        sourceIds: [
            ...params.payload.sources.flatMap((source) =>
                source.chunks.map((chunk) => chunk.contentEntityId.trim()),
            ),
            ...params.payload.annotations.map((annotation) =>
                annotation.contentEntityId.trim(),
            ),
        ],
        contentEntityIds: [
            ...new Set(
                params.payload.sources.map((source) =>
                    source.contentEntityId.trim(),
                ),
            ),
        ],
        contentProcessingRequestIds:
            typeof processingRequestId === 'string'
                ? [processingRequestId.trim()]
                : [],
    }
}

function summarizeSourcePayload(payload: SourceBearingPayload): string {
    const chunkCount = payload.sources.reduce(
        (count, source) => count + source.chunks.length,
        0,
    )
    return `${AI_RUNTIME_UNTRUSTED_SOURCE_INSTRUCTION} Fetched ${payload.sources.length} source${payload.sources.length === 1 ? '' : 's'} with ${chunkCount} citable chunk${chunkCount === 1 ? '' : 's'} and ${payload.annotations.length} annotation${payload.annotations.length === 1 ? '' : 's'}. See structuredContent for the source data.`
}

function requireActionScopes(
    action: MemexActionDefinition,
    context: McpRuntimeContext,
) {
    if (!context.enforceScopes) {
        return
    }

    for (const scope of action.requiredScopes) {
        if (!context.grantedScopes?.includes(scope)) {
            throw new Error(
                `Connector token is missing required scope: ${scope}`,
            )
        }
    }
}

function requireRuntimeAuthority(
    action: MemexActionDefinition,
    context: McpRuntimeContext,
) {
    if (
        context.authType === 'runtime' &&
        getMemexActionApprovalMode(action, 'agent') === 'required'
    ) {
        throw new Error(
            `${action.id} needs the user's approval, which an agent run cannot give. It was not performed. Tell the user to do it in Memex.`,
        )
    }
}

function getAccessModeForSharingLinkAccess(
    access: SharingLinkAccess,
): 'public_link' | 'public_link_contribute' {
    return access === 'collaborate' ? 'public_link_contribute' : 'public_link'
}

/** The MCP server's database role cannot write library data on hosted Memex. */
async function invokeAsUser<Name extends CloudFunctionName>(
    deps: FunctionHandlerDeps,
    name: Name,
    input: CloudFunctionMap[Name]['input'],
): Promise<CloudFunctionMap[Name]['output']> {
    if (!deps.invokeRegisteredFunction) {
        throw new Error('Action execution is unavailable in this runtime')
    }
    return (await deps.invokeRegisteredFunction(
        name,
        input as Record<string, unknown>,
    )) as CloudFunctionMap[Name]['output']
}

async function executeActionAsUser(
    deps: FunctionHandlerDeps,
    request: ExecuteMemexActionInput,
): Promise<ExecuteMemexActionOutput> {
    if (!deps.invokeRegisteredFunction) {
        throw new Error('Action execution is unavailable in this runtime')
    }
    return (await deps.invokeRegisteredFunction('execute-action', {
        ...request,
    })) as ExecuteMemexActionOutput
}

async function ensureApiSharingLink(params: {
    contentId: string
    access: SharingLinkAccess
    deps: FunctionHandlerDeps
}) {
    const accessMode = getAccessModeForSharingLinkAccess(params.access)
    const link = await invokeAsUser(
        params.deps,
        'ensure-shared-library-entry-link',
        { contentId: params.contentId, accessMode },
    )
    const updated =
        link.accessMode === accessMode
            ? link
            : await invokeAsUser(
                  params.deps,
                  'update-shared-library-entry-link-permission',
                  {
                      sharedResourceId: link.sharedResourceId,
                      permission:
                          params.access === 'collaborate'
                              ? 'collaborate'
                              : 'read',
                  },
              )
    return buildApiSharingLinkResponse(
        { ...link, accessMode: updated.accessMode },
        params.deps.mcpRuntimeWorkflow.shareLinkOrigin,
    )
}

async function listApiSharingLinks(params: {
    contentId?: string
    contentType?: (typeof PERSISTED_CONTENT_ENTITY_TYPES)[number]
    access?: SharingLinkAccess
    deps: FunctionHandlerDeps
}) {
    const accessMode = params.access
        ? getAccessModeForSharingLinkAccess(params.access)
        : undefined
    const response =
        await params.deps.mcpRuntimeWorkflow.listSharedLibraryEntryLinks(
            {
                contentId: params.contentId,
                contentType: params.contentType,
                accessMode,
            },
            params.deps,
        )

    return {
        links: response.links.map((link) =>
            buildApiSharingLinkResponse(
                link,
                params.deps.mcpRuntimeWorkflow.shareLinkOrigin,
            ),
        ),
    }
}

/** Actions that write to the database themselves instead of invoking a function. */
const DIRECT_WRITE_ACTION_IDS: ReadonlySet<MemexActionId> = new Set([
    'agent.threads.delete',
    'settings.update',
    'settings.update_blocklist',
    'tags.create',
    'tags.delete',
    'tags.ensure_in_folder',
    'tags.remove_from_contents',
    'tags.update',
])

const MCP_BACKEND_ACTION_ADAPTERS = new Map<
    MemexActionId,
    McpActionRuntimeAdapter
>([
    [
        'library.search',
        async (args, context) => {
            const response =
                await context.userDeps.mcpRuntimeWorkflow.searchContentApi(
                    args as never,
                    context.userDeps,
                )
            return buildMcpResponse(response, {
                status: response.error ? 'incomplete' : 'completed',
                summary: response.error
                    ? `Search incomplete: ${response.error}`
                    : `Search complete: ${response.meta.returnedCount} items returned.`,
            })
        },
    ],
    [
        'library.save_url',
        async (args, context) =>
            buildMcpResponse(
                await invokeAsUser(
                    context.userDeps,
                    'save-content-by-url',
                    args as never,
                ),
            ),
    ],
    [
        'tags.ensure_on_contents',
        async (args, context) => {
            const result = await executeActionAsUser(context.userDeps, {
                actionId: 'tags.ensure_on_contents',
                input: args,
            })
            if (result.status !== 'completed') {
                throw new Error('The tag was not attached')
            }
            const response = result.output as Awaited<
                ReturnType<typeof ensureTagOnContents>
            >
            return buildMcpResponse(response, {
                status: response.status,
                summary: `Tag "${response.tag.name}" attached and verified for ${response.contentIds.length} content items.`,
            })
        },
    ],
    [
        'sharing.create_link',
        async (args, context) =>
            buildMcpResponse(
                await ensureApiSharingLink({
                    contentId: args.contentId as string,
                    access: args.access as SharingLinkAccess,
                    deps: context.userDeps,
                }),
            ),
    ],
    [
        'sharing.list_links',
        async (args, context) =>
            buildMcpResponse(
                await listApiSharingLinks({
                    contentId: args.contentId as string | undefined,
                    contentType: args.contentType as
                        | (typeof PERSISTED_CONTENT_ENTITY_TYPES)[number]
                        | undefined,
                    access: args.access as SharingLinkAccess | undefined,
                    deps: context.userDeps,
                }),
            ),
    ],
])

function buildBackendActionExecutorRegistry(): MemexActionExecutorRegistry<
    McpRuntimeContext,
    ExecuteMemexActionOutput
> {
    const executors: Partial<
        Record<
            MemexActionId,
            MemexActionExecutor<McpRuntimeContext, ExecuteMemexActionOutput>
        >
    > = {}

    for (const action of MEMEX_ACTION_CATALOG) {
        if (
            !action.bindings.mcp ||
            (action.targets != null &&
                !action.targets.includes('hosted-backend'))
        ) {
            continue
        }
        const actionId = action.id
        executors[actionId] = ({ input, context }) =>
            DIRECT_WRITE_ACTION_IDS.has(actionId)
                ? executeActionAsUser(context.userDeps, {
                      actionId,
                      input,
                  })
                : context.userDeps.mcpRuntimeWorkflow.executeAction(
                      { actionId, input },
                      context.userDeps,
                  )
    }

    for (const [actionId, adapter] of MCP_BACKEND_ACTION_ADAPTERS) {
        if (!executors[actionId]) {
            throw new Error(
                `MCP backend action adapter has no backend executor: ${actionId}`,
            )
        }
        executors[actionId] = async ({ input, context }) => {
            const response = await adapter(input, context)
            return {
                status: 'completed',
                actionId,
                output: response.structuredContent,
            }
        }
    }

    return Object.freeze(executors)
}

const MCP_BACKEND_ACTION_EXECUTORS = buildBackendActionExecutorRegistry()
const MCP_BACKEND_TARGET = compileMemexMcpTarget({
    target: 'hosted-backend',
    executors: MCP_BACKEND_ACTION_EXECUTORS,
})

function discoverBackendActions(
    args: Record<string, unknown>,
    context: McpRuntimeContext,
) {
    const requestedMaxActions =
        typeof args.maxActions === 'number' && Number.isFinite(args.maxActions)
            ? Math.max(1, Math.min(args.maxActions, 8))
            : 6

    return MCP_BACKEND_TARGET.discoverActions({
        request: args.request as string,
        maxActions: requestedMaxActions,
        grantedScopes: context.enforceScopes
            ? context.grantedScopes
            : undefined,
    }).map((card) => ({
        ...card,
        approval: getMemexActionApprovalMode(getMemexAction(card.id), 'agent'),
    }))
}

function hasGrantedScopes(
    action: MemexActionDefinition,
    context: McpRuntimeContext,
): boolean {
    return (
        !context.enforceScopes ||
        action.requiredScopes.every((scope) =>
            context.grantedScopes?.includes(scope),
        )
    )
}

async function isPurposeEnabled(
    purpose: MemexActionPurposeDefinition,
    context: McpRuntimeContext,
): Promise<boolean> {
    if (!purpose.featureFlagId) {
        return true
    }
    const userId = context.userDeps.userId
    return userId
        ? context.userDeps.mcpRuntimeWorkflow.isFeatureEnabledForUser(
              context.userDeps,
              userId,
              purpose.featureFlagId,
          )
        : false
}

function getPurposeActions(
    purpose: MemexActionPurposeDefinition,
    context: McpRuntimeContext,
) {
    return MCP_BACKEND_TARGET.actions.flatMap((action) => {
        const description = purpose.actions[action.id]
        return description && hasGrantedScopes(action.definition, context)
            ? [{ ...action.card, description }]
            : []
    })
}

async function discoverByPurpose(
    args: Record<string, unknown>,
    context: McpRuntimeContext,
) {
    const purposes = (
        await Promise.all(
            MEMEX_ACTION_PURPOSES.map(async (purpose) =>
                (await isPurposeEnabled(purpose, context)) &&
                getPurposeActions(purpose, context).length > 0
                    ? [purpose]
                    : [],
            ),
        )
    ).flat()
    if (args.purpose === undefined) {
        return {
            purposes: purposes.map(({ id, description }) => ({
                purpose: id,
                description,
            })),
        }
    }
    const purpose = purposes.find(({ id }) => id === args.purpose)
    if (!purpose) {
        throw new Error(`Memex purpose ${args.purpose} is not available`)
    }
    return { actions: getPurposeActions(purpose, context) }
}

async function requirePurposeAction(
    action: MemexActionDefinition,
    context: McpRuntimeContext,
    toolName: string,
) {
    const purpose = getMemexActionPurpose(action.id)
    if (!purpose || !(await isPurposeEnabled(purpose, context))) {
        throw new Error(
            `Action ${action.id} is not available through ${toolName}`,
        )
    }
}

function buildGatewayToolDefinitions(
    context: McpRuntimeContext,
): McpToolDefinition[] {
    return MCP_BACKEND_TARGET.gateways
        .filter(
            (gateway) =>
                gateway.id === 'discover_actions' ||
                MCP_BACKEND_TARGET.actions.some(
                    (action) =>
                        action.name === gateway.name &&
                        (!context.enforceScopes ||
                            action.requiredScopes.every((scope) =>
                                context.grantedScopes?.includes(scope),
                            )),
                ),
        )
        .map((gateway) => ({
            ...gateway,
            ...(gateway.id === 'discover_actions' &&
            context.authType !== 'runtime'
                ? MCP_PURPOSE_DISCOVERY_TOOL
                : {}),
            execute:
                gateway.id === 'discover_actions'
                    ? async (args: Record<string, unknown>) =>
                          buildMcpResponse(
                              context.authType === 'runtime'
                                  ? {
                                        actions: discoverBackendActions(
                                            args,
                                            context,
                                        ),
                                    }
                                  : await discoverByPurpose(args, context),
                          )
                    : async (args: Record<string, unknown>) => {
                          const action = getMemexAction(
                              args.actionId as MemexActionId,
                          )
                          if (!action.bindings.mcp) {
                              throw new Error(
                                  `Action ${action.id} is not available through ${gateway.name}`,
                              )
                          }
                          requireActionScopes(action, context)
                          requireRuntimeAuthority(action, context)
                          if (context.authType !== 'runtime') {
                              await requirePurposeAction(
                                  action,
                                  context,
                                  gateway.name,
                              )
                          }
                          if (
                              action.sourceProjection &&
                              context.authType === 'runtime' &&
                              context.sourceProtocolVersion !==
                                  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION
                          ) {
                              throw new Error(
                                  `Runtime full-content fetch requires source protocol version ${AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION}`,
                              )
                          }
                          const result = await MCP_BACKEND_TARGET.executeAction(
                              {
                                  toolName:
                                      gateway.id === 'read_action'
                                          ? 'read_action'
                                          : 'write_action',
                                  actionId: action.id,
                                  input: args.input as Record<string, unknown>,
                              },
                              context,
                          )
                          if (result.status !== 'completed') {
                              throw new Error(
                                  result.status === 'input_required'
                                      ? `${action.id} requires input: ${result.question}`
                                      : `${action.id} requires approval before it can complete`,
                              )
                          }
                          const sourcePayload = getSourceBearingPayload({
                              action,
                              result,
                          })
                          if (sourcePayload != null) {
                              if (
                                  context.sourceProtocolVersion !==
                                  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION
                              ) {
                                  return buildMcpResponse(
                                      labelUntrustedContent(
                                          sourcePayload.output,
                                      ),
                                      undefined,
                                      summarizeSourcePayload(sourcePayload),
                                  )
                              }
                              const envelope = buildSourceRegistrationEnvelope({
                                  action,
                                  result,
                                  payload: sourcePayload,
                              })
                              return buildMcpResponse(
                                  labelUntrustedContent(sourcePayload.output),
                                  undefined,
                                  summarizeSourcePayload(sourcePayload),
                                  {
                                      [AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY]:
                                          envelope,
                                  },
                              )
                          }
                          return buildMcpResponse(labelUntrustedContent(result))
                      },
        }))
}

export function buildMcpToolDefinitions(
    context: McpRuntimeContext,
): McpToolDefinition[] {
    const gatewayDefinitions = buildGatewayToolDefinitions(context)
    const allowedRuntimeTools = new Set(
        getMemexRuntimeMcpToolDefinitions({
            grantedScopes: context.enforceScopes
                ? (context.grantedScopes ?? [])
                : undefined,
        }).map((tool) => tool.name),
    )
    const definitions = gatewayDefinitions
        .filter(
            (tool) =>
                context.authType !== 'runtime' ||
                allowedRuntimeTools.has(tool.name),
        )
        .sort((left, right) => left.order - right.order)
    const seenNames = new Set<string>()

    for (const definition of definitions) {
        if (seenNames.has(definition.name)) {
            throw new Error(`Duplicate generated MCP tool: ${definition.name}`)
        }
        seenNames.add(definition.name)
    }

    return definitions
}

export function registerMcpToolsFromCatalog(
    server: McpServer,
    context: McpRuntimeContext,
) {
    for (const tool of buildMcpToolDefinitions(context)) {
        server.registerTool(
            tool.name,
            {
                title: tool.title,
                description: tool.description,
                annotations: tool.annotations,
                inputSchema: tool.inputSchema,
            },
            async (args) => {
                try {
                    return await tool.execute(args)
                } catch (error) {
                    const message = await getErrorMessage(error)
                    if (error instanceof Error && error.message === message) {
                        throw error
                    }
                    throw new Error(message)
                }
            },
        )
    }
    if (context.authType === 'runtime') {
        server.server.setRequestHandler(ListToolsRequestSchema, async () => ({
            tools: listMemexRuntimeMcpTools({
                grantedScopes: context.enforceScopes
                    ? (context.grantedScopes ?? [])
                    : undefined,
            }),
        }))
    }
}
