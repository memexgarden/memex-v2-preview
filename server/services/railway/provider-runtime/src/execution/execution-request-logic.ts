import { randomUUID } from 'node:crypto'
import { Logic } from '@app/common/features/core/logic/logic'
import {
    AI_RUNTIME_EXECUTION_SPEEDS,
    parseAiExecutionSourceEffectsProtocolVersion,
    type AiExecution,
    type AiExecutionRequest,
    type AiExecutionStartRequest,
    type AiRuntimeConnection,
    type AiRuntimeExecutionSpeed,
    type AiRuntimeTaskKind,
    type AiRuntimeTaskSelection,
} from '@app/common/features/ai-runtime'
import type { AiRuntimeStorage } from '../storage/ai-runtime-storage'

export function isTaskKind(value: string): value is AiRuntimeTaskKind {
    return [
        'chat',
        'voice_rewrite',
        'auto_tagging',
        'content_summary',
    ].includes(value)
}

function normalizeExecutionRequest(
    body: Partial<AiExecutionStartRequest> & { input?: unknown },
    params: {
        userId: string
        connectionId: string
        modelId?: string | null
        thinkingLevel?: string
        speed: AiRuntimeExecutionSpeed
        fastServiceTier?: string
    },
): AiExecutionRequest {
    if (!body.taskKind || !isTaskKind(body.taskKind)) {
        throw new Error('A valid taskKind is required')
    }
    if (body.mcpPolicy?.servers?.length) {
        throw new Error('Execution requests cannot supply MCP servers')
    }
    if (body.workspace?.files?.length) {
        throw new Error('Execution requests cannot supply workspace files')
    }
    const executionId = body.executionId?.trim() || randomUUID()
    const input =
        typeof body.input === 'string'
            ? { type: 'text' as const, text: body.input }
            : body.input &&
                typeof body.input === 'object' &&
                'type' in body.input
              ? (body.input as AiExecutionRequest['input'])
              : { type: 'text' as const, text: '' }
    const metadata = { ...body.metadata }
    const restart = body.conversationRestart
    if (restart != null) {
        if (
            typeof restart !== 'object' ||
            typeof restart.messageId !== 'string' ||
            !restart.messageId.trim() ||
            (restart.expectedRevision != null &&
                (!Number.isSafeInteger(restart.expectedRevision) ||
                    restart.expectedRevision < 0))
        ) {
            throw new Error('A valid conversation restart message is required')
        }
    }
    if (params.modelId) metadata.model = params.modelId
    if (params.thinkingLevel) metadata.thinkingLevel = params.thinkingLevel
    else delete metadata.thinkingLevel
    metadata.speed = params.speed
    if (params.fastServiceTier)
        metadata.fastServiceTier = params.fastServiceTier
    else delete metadata.fastServiceTier
    return {
        version: 1,
        sourceEffectsProtocolVersion:
            parseAiExecutionSourceEffectsProtocolVersion(
                body.sourceEffectsProtocolVersion,
            ),
        executionId,
        userId: params.userId,
        connectionId: params.connectionId,
        sessionBindingId: body.sessionBindingId,
        expectedStateGeneration: body.expectedStateGeneration,
        ...(restart
            ? {
                  conversationRestart: {
                      messageId: restart.messageId.trim(),
                      ...(restart.expectedRevision != null
                          ? { expectedRevision: restart.expectedRevision }
                          : {}),
                  },
              }
            : {}),
        taskKind: body.taskKind,
        input,
        instructionProfile: body.instructionProfile ?? {
            id: `memex:${body.taskKind}`,
            version: '1',
            instructions: '',
        },
        sourcePackets: body.sourcePackets ?? [],
        workspace: { files: [] },
        toolPolicy: body.toolPolicy ?? { approval: 'provider_default' },
        mcpPolicy: {
            ...body.mcpPolicy,
            memexGatewayEnabled: body.mcpPolicy?.memexGatewayEnabled ?? false,
            servers: [],
        },
        resultContract: body.resultContract ?? { type: 'text' },
        metadata,
    }
}

function parseExecutionSpeed(
    value: unknown,
): AiRuntimeExecutionSpeed | undefined {
    if (value === undefined) return undefined
    const speed = AI_RUNTIME_EXECUTION_SPEEDS.find((entry) => entry === value)
    if (!speed) throw new Error("metadata.speed must be 'standard' or 'fast'")
    return speed
}

interface ExecutionRequestDeps {
    storage: Pick<AiRuntimeStorage, 'getExecution'>
    createForTask(
        userId: string,
        taskKind: AiRuntimeTaskKind,
        prepareRequest: () => Promise<{
            request: AiExecutionRequest
            connection: AiRuntimeConnection
        }>,
    ): Promise<AiExecution>
    resolveForExecution(params: {
        userId: string
        taskKind: AiRuntimeTaskKind
        requestedConnectionId?: string
        requestedModel?: string
        requestedThinkingLevel?: string
        requestedSpeed?: AiRuntimeExecutionSpeed
        persistPreference: boolean
    }): Promise<{
        selection: AiRuntimeTaskSelection
        thinkingLevel?: string
        speed: AiRuntimeExecutionSpeed
        fastServiceTier?: string
    }>
}

export class ExecutionRequestLogic extends Logic<
    ExecutionRequestDeps,
    Record<string, never>
> {
    constructor(deps: ExecutionRequestDeps) {
        super({ deps, initialState: {} })
    }

    getExecution(
        userId: string,
        executionId: string,
        options?: { includeLastEventSequence?: boolean },
    ): Promise<AiExecution> {
        return this.deps.storage.getExecution(userId, executionId, options)
    }

    create(params: {
        userId: string
        taskKind: AiRuntimeTaskKind
        body: Partial<AiExecutionStartRequest>
    }): Promise<AiExecution> {
        const { userId, taskKind, body } = params
        const requestedSpeed = parseExecutionSpeed(body.metadata?.speed)
        return this.deps.createForTask(userId, taskKind, async () => {
            const { selection, thinkingLevel, speed, fastServiceTier } =
                await this.deps.resolveForExecution({
                    persistPreference: true,
                    userId,
                    taskKind,
                    requestedConnectionId: body.connectionId,
                    requestedModel:
                        typeof body.metadata?.model === 'string'
                            ? body.metadata.model
                            : undefined,
                    requestedThinkingLevel:
                        typeof body.metadata?.thinkingLevel === 'string'
                            ? body.metadata.thinkingLevel
                            : undefined,
                    requestedSpeed,
                })
            return {
                request: normalizeExecutionRequest(body, {
                    userId,
                    connectionId: selection.connection.id,
                    modelId: selection.modelId,
                    thinkingLevel,
                    speed,
                    fastServiceTier,
                }),
                connection: selection.connection,
            }
        })
    }
}
