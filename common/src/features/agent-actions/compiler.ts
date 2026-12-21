import { MEMEX_ACTION_CATALOG } from './catalog'
import { discoverMemexActionsFromCatalog, toMemexActionCard } from './discovery'
import { MEMEX_MCP_GATEWAY_CATALOG } from './mcp'
import type {
    DiscoverMemexActionsInput,
    ExecuteMemexActionInput,
    MemexActionCard,
    MemexActionDefinition,
    MemexActionId,
    MemexMcpExecutionToolName,
    MemexMcpGatewayDefinition,
} from './types'

export interface MemexActionExecutionRequest<TContext> {
    action: MemexActionDefinition
    input: Record<string, unknown>
    context: TContext
}

export type MemexActionExecutor<TContext, TOutput> = (
    request: MemexActionExecutionRequest<TContext>,
) => TOutput | Promise<TOutput>

export type MemexActionExecutorRegistry<TContext, TOutput> = Readonly<
    Partial<Record<MemexActionId, MemexActionExecutor<TContext, TOutput>>>
>

export interface MemexMcpActionContract extends MemexActionCard {
    inputDescription: string
    outputDescription: string
}

export interface CompiledMemexMcpAction<
    TContext,
    TOutput,
> extends MemexMcpActionContract {
    definition: MemexActionDefinition
    card: MemexActionCard
    execute: MemexActionExecutor<TContext, TOutput>
}

export interface CompiledMemexMcpTarget<TContext, TOutput> {
    target: string
    gateways: readonly MemexMcpGatewayDefinition[]
    actions: readonly CompiledMemexMcpAction<TContext, TOutput>[]
    listActions: () => readonly MemexMcpActionContract[]
    discoverActions: (
        input: Omit<DiscoverMemexActionsInput, 'surface'>,
    ) => MemexActionCard[]
    executeAction: (
        request: ExecuteMemexActionInput & {
            toolName: MemexMcpExecutionToolName
        },
        context: TContext,
    ) => Promise<TOutput>
}

export interface CompileMemexMcpTargetInput<TContext, TOutput> {
    target: string
    executors: MemexActionExecutorRegistry<TContext, TOutput>
}

function getRegisteredExecutor<TContext, TOutput>(params: {
    actionId: MemexActionId
    executors: MemexActionExecutorRegistry<TContext, TOutput>
}): MemexActionExecutor<TContext, TOutput> | undefined {
    if (
        !Object.prototype.hasOwnProperty.call(params.executors, params.actionId)
    ) {
        return undefined
    }

    const executor = params.executors[params.actionId]
    if (executor != null && typeof executor !== 'function') {
        throw new Error(
            `Memex action executor must be a function: ${params.actionId}`,
        )
    }
    return executor
}

export function compileMemexMcpTarget<TContext, TOutput>(
    input: CompileMemexMcpTargetInput<TContext, TOutput>,
): CompiledMemexMcpTarget<TContext, TOutput> {
    const target = input.target.trim()
    if (!target) {
        throw new Error('Memex MCP target name is required')
    }

    const actions = MEMEX_ACTION_CATALOG.flatMap((action) => {
        if (
            action.bindings.mcp == null ||
            (action.targets != null && !action.targets.includes(target))
        ) {
            return []
        }

        const executor = getRegisteredExecutor({
            actionId: action.id,
            executors: input.executors,
        })
        if (!executor) {
            return []
        }

        const card = toMemexActionCard(action, 'mcp')
        const contract = Object.freeze({
            ...card,
            inputDescription: card.inputSummary,
            outputDescription: action.outputDescription ?? action.description,
        })
        return [
            Object.freeze({
                ...contract,
                definition: action,
                card,
                execute: executor,
            }),
        ]
    })
    const actionById = new Map(actions.map((action) => [action.id, action]))
    const actionDefinitions = actions.map((action) => action.definition)
    const actionContracts = Object.freeze(
        actions.map(
            ({
                definition: _definition,
                card: _card,
                execute: _execute,
                ...rest
            }) => Object.freeze(rest),
        ),
    )

    return Object.freeze({
        target,
        gateways: MEMEX_MCP_GATEWAY_CATALOG.filter(
            (gateway) =>
                gateway.id === 'discover_actions' ||
                actions.some((action) => action.name === gateway.name),
        ),
        actions: Object.freeze(actions),
        listActions: () => actionContracts,
        discoverActions: (
            discoveryInput: Omit<DiscoverMemexActionsInput, 'surface'>,
        ) =>
            discoverMemexActionsFromCatalog(
                { ...discoveryInput, surface: 'mcp' },
                actionDefinitions,
            ),
        executeAction: async (
            request: ExecuteMemexActionInput & {
                toolName: MemexMcpExecutionToolName
            },
            context: TContext,
        ) => {
            const action = actionById.get(request.actionId)
            if (!action) {
                throw new Error(
                    `Memex action ${request.actionId} has no executor for target ${target}`,
                )
            }

            if (request.toolName !== action.name) {
                throw new Error(
                    `Action ${action.id} requires ${action.name}; it cannot run through ${request.toolName}`,
                )
            }

            return action.execute({
                action: action.definition,
                input: request.input,
                context,
            })
        },
    })
}
