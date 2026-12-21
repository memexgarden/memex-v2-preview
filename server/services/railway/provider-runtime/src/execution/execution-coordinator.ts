import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import { subscriptionAuthenticationFailure } from '../auth/subscription-auth-failure'
import type { AiRuntimeCitation } from '@app/common/features/ai-runtime'
import {
    AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION,
    getAiRuntimeSourceReferenceId,
    parseAiExecutionSourceEffectsProtocolVersion,
    type AiExecutionStateChanges,
} from '@app/common/features/ai-runtime'
import {
    AI_RUNTIME_CITATION_INSTRUCTION,
    AiRuntimeCitationCanonicalizer,
    AiRuntimeCitationValidationError,
    canonicalizeAiRuntimeReferenceHandlesInValue,
    type AiRuntimeCitationCanonicalizationResult,
} from '@app/common/features/ai-runtime/citations'
import type {
    AiExecution,
    AiExecutionApprovalDecision,
    AiExecutionRequest,
    AiExecutionResult,
    AiExecutionSessionBinding,
    AiRuntimeConnection,
} from '../types'
import { ProviderAdapterRegistry } from '../adapters/adapter-registry'
import {
    parseProviderFrame,
    type ProviderProtocolSession,
} from '../adapters/provider-runtime-adapter'
import type { RuntimeProcessHandle } from './process-executor'
import type { ProviderProcessRunner } from './provider-process-runner'
import { ExecutionWorkspaceManager } from './workspace-manager'
import { NativeStateHomeManager } from '../state/native-state-home'
import { restoreNativeHomeBundle } from '../state/native-home-bundle'
import type {
    SubscriptionCredentialOwner,
    SubscriptionCredentialLease,
} from '../auth/subscription-credential-logic'
import {
    AiRuntimeStorage,
    type ConversationRestartTarget,
} from '../storage/ai-runtime-storage'
import type { AppendOnlyEventPublisher } from '../events/append-only-event-publisher'
import { ExecutionMcpProxy } from './mcp-proxy'
import { ProviderExecutionSourceRegistry } from './source-registry'
import { ExecutionCapacity } from './execution-capacity'

interface ActiveExecution {
    execution: AiExecution
    protocol: ProviderProtocolSession
    process: RuntimeProcessHandle
    session: AiExecutionSessionBinding
}

interface AdmittedExecution {
    execution: AiExecution
    session: AiExecutionSessionBinding
    authority: AbortController
}

class ConnectionRevokedError extends Error {
    constructor() {
        super('The provider connection was disconnected.')
    }
}

class RetrySummaryAuthenticationError extends Error {}

class RetryProviderRateLimitError extends Error {}

const MAX_FAILED_CONNECTION_CHECKS = 5
const RATE_LIMIT_RETRY_DELAYS_MS = [5_000, 10_000, 20_000] as const

class ProviderToolExecutionError extends Error {
    constructor(
        readonly code: 'tool_failed' | 'mcp_failed',
        message: string,
    ) {
        super(message)
        this.name = 'ProviderToolExecutionError'
    }
}

function buildCitationRepairPrompt(
    validationMessage: string,
    sourceCount: number,
): string {
    return [
        `Your answer was rejected because its citations are invalid: ${validationMessage}.`,
        'Reply with the complete corrected answer. Keep its content and only move, fix or remove its references, following these rules:',
        AI_RUNTIME_CITATION_INSTRUCTION,
        sourceCount === 0
            ? 'This run has no citable source, so the answer must contain no {{ref-N}} reference.'
            : `This run has ${sourceCount} citable sources, {{ref-1}} to {{ref-${sourceCount}}}; remove any other reference.`,
        'Each reference goes after the closing punctuation of its sentence, on the same line: write "Plants make sugar.{{ref-1}}", never "Plants make sugar {{ref-1}}." and never a reference on a line of its own.',
    ].join('\n')
}

function parseStructuredResult(text: string): never {
    const normalized = text
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '')
    try {
        return JSON.parse(normalized) as never
    } catch {
        throw new AiRuntimeCitationValidationError(
            'invalid_structure',
            'Provider returned invalid structured output',
        )
    }
}

function combineFailureMessage(
    errorMessage: string,
    extraParts: readonly string[],
): string {
    const parts: string[] = []
    const seenLines = new Set<string>()
    const addSeenLines = (text: string) => {
        for (const line of text.split('\n')) {
            const trimmedLine = line.trim()
            if (trimmedLine) seenLines.add(trimmedLine)
        }
    }

    const base = errorMessage.trim()
    if (base) {
        parts.push(base)
        addSeenLines(base)
    }

    for (const part of extraParts) {
        const trimmed = part.trim()
        if (!trimmed) continue
        if (parts.some((existing) => existing.includes(trimmed))) continue
        const distinctLines = trimmed.split('\n').filter((line) => {
            const trimmedLine = line.trim()
            return !trimmedLine || !seenLines.has(trimmedLine)
        })
        const cleaned = distinctLines.join('\n').trim()
        if (!cleaned) continue
        parts.push(cleaned)
        addSeenLines(cleaned)
    }

    return parts.join('\n')
}

function classifyExecutionFailure(
    error: unknown,
    stderrTail: string,
    providerErrorMessage = '',
): {
    status: 'failed' | 'waiting_for_authentication' | 'waiting_for_quota'
    code:
        | 'authentication_required'
        | 'quota_exhausted'
        | 'rate_limited'
        | 'runtime_incompatible'
        | 'session_unrecoverable'
        | 'invalid_result'
        | 'tool_failed'
        | 'mcp_failed'
        | 'internal_error'
    message: string
    retryable: boolean
} {
    const errorMessage = (
        error instanceof Error ? error.message : String(error)
    ).trim()
    if (error instanceof AiRuntimeCitationValidationError) {
        return {
            status: 'failed',
            code: 'invalid_result',
            message: errorMessage,
            retryable: false,
        }
    }
    if (error instanceof ProviderToolExecutionError) {
        return {
            status: 'failed',
            code: error.code,
            message: error.message,
            retryable: false,
        }
    }
    const supplementalOutput = combineFailureMessage('', [
        stderrTail,
        providerErrorMessage,
    ])
    const message = combineFailureMessage(errorMessage, [
        stderrTail,
        providerErrorMessage,
    ])
    const normalized = message.toLowerCase()
    const authenticationFailure = subscriptionAuthenticationFailure(
        error,
        supplementalOutput,
    )
    if (authenticationFailure) {
        return {
            status: 'waiting_for_authentication',
            code: 'authentication_required',
            message: authenticationFailure,
            retryable: false,
        }
    }
    if (
        /quota|usage limit|credit balance|insufficient credits/.test(normalized)
    ) {
        return {
            status: 'waiting_for_quota',
            code: 'quota_exhausted',
            message: 'The provider account has exhausted its available quota.',
            retryable: false,
        }
    }
    if (/rate.?limit|\b429\b/.test(normalized)) {
        return {
            status: 'waiting_for_quota',
            code: 'rate_limited',
            message: 'The provider temporarily rate-limited this connection.',
            retryable: true,
        }
    }
    if (
        /session.*(corrupt|missing|not found)|no conversation found|failed to restore|checksum mismatch/.test(
            normalized,
        )
    ) {
        return {
            status: 'failed',
            code: 'session_unrecoverable',
            message: 'The provider-native session could not be restored.',
            retryable: false,
        }
    }
    if (
        /enoent|not found.*(codex|claude|grok)|unknown option|unsupported protocol/.test(
            normalized,
        )
    ) {
        return {
            status: 'failed',
            code: 'runtime_incompatible',
            message:
                'The pinned provider runtime is unavailable or incompatible.',
            retryable: false,
        }
    }
    return {
        status: 'failed',
        code: 'internal_error',
        message: /\b401\b|\bunauthorized\b/.test(normalized)
            ? errorMessage || message
            : message,
        retryable: true,
    }
}

function buildNormalizedCitations(params: {
    executionId: string
    canonicalized: AiRuntimeCitationCanonicalizationResult
}): AiRuntimeCitation[] {
    return params.canonicalized.citations.map((citation, index) => ({
        id: `${params.executionId}:citation:${index + 1}`,
        sourceId: citation.source.id,
        sourceSegmentIds: citation.source.segments.map((segment) => segment.id),
        canonicalToken: citation.canonicalToken,
        label: citation.source.title,
        url: citation.source.url,
        status: 'resolved',
        metadata: {
            ...(citation.source.metadata ?? {}),
            markerIndex: citation.markerIndex,
            contentEntityId:
                citation.source.contentEntityId ?? citation.source.id,
        },
    }))
}

function mergeExecutionStateChanges(
    current: AiExecutionStateChanges | undefined,
    sourceEffects: AiExecutionStateChanges,
): AiExecutionStateChanges {
    const mergeIds = (left?: string[], right?: string[]) => {
        const ids = [...new Set([...(left ?? []), ...(right ?? [])])]
        return ids.length ? ids : undefined
    }
    const contentEntityIds = mergeIds(
        current?.contentEntityIds,
        sourceEffects.contentEntityIds,
    )
    const contentProcessingRequestIds = mergeIds(
        current?.contentProcessingRequestIds,
        sourceEffects.contentProcessingRequestIds,
    )
    return {
        ...(current ?? {}),
        ...(contentEntityIds ? { contentEntityIds } : {}),
        ...(contentProcessingRequestIds ? { contentProcessingRequestIds } : {}),
    }
}

function getPreparedSourceEffects(
    execution: AiExecution,
): AiExecutionStateChanges {
    const value = execution.request.metadata?.providerChatSourceEffects
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    const record = value as Record<string, unknown>
    const strings = (candidate: unknown) =>
        Array.isArray(candidate)
            ? candidate.filter(
                  (id): id is string =>
                      typeof id === 'string' && id.trim().length > 0,
              )
            : []
    return {
        contentEntityIds: strings(record.contentEntityIds),
        contentProcessingRequestIds: strings(
            record.contentProcessingRequestIds,
        ),
    }
}

export class ExecutionCoordinator {
    private readonly active = new Map<string, ActiveExecution>()
    private readonly pendingCancellations = new Set<string>()
    private readonly running = new Set<Promise<void>>()
    private readonly sessionRuns = new Map<string, Promise<void>>()
    private readonly sessionCheckpoints = new Map<string, Promise<void>>()
    private readonly conversationAdmissions = new Map<string, Promise<void>>()
    private readonly admittedExecutions = new Map<string, AdmittedExecution>()
    private connectionCheck?: NodeJS.Timeout
    private failedConnectionChecks = 0
    private stopping = false

    constructor(
        private readonly storage: AiRuntimeStorage,
        private readonly adapters: ProviderAdapterRegistry,
        private readonly processes: ProviderProcessRunner,
        private readonly stateHomes: NativeStateHomeManager,
        private readonly workspaces: ExecutionWorkspaceManager,
        private readonly events: AppendOnlyEventPublisher,
        private readonly memexMcpUrl: string,
        private readonly credentials: SubscriptionCredentialOwner,
        private readonly capacity = new ExecutionCapacity(),
    ) {}

    hasActiveExecutions(): boolean {
        return (
            this.active.size > 0 ||
            this.running.size > 0 ||
            this.admittedExecutions.size > 0 ||
            this.sessionRuns.size > 0 ||
            this.sessionCheckpoints.size > 0 ||
            this.conversationAdmissions.size > 0
        )
    }

    async create(
        userId: string,
        request: AiExecutionRequest,
    ): Promise<AiExecution> {
        return this.createForTask(userId, request.taskKind, async () => ({
            request,
            connection: await this.storage.getConnection(
                userId,
                request.connectionId,
            ),
        }))
    }

    async createForTask(
        userId: string,
        taskKind: AiExecutionRequest['taskKind'],
        prepareRequest: () => Promise<{
            request: AiExecutionRequest
            connection: AiRuntimeConnection
        }>,
    ): Promise<AiExecution> {
        if (this.stopping) throw new Error('Provider runtime is shutting down')
        const { request, connection } = await prepareRequest()
        if (request.userId !== userId || request.taskKind !== taskKind) {
            throw new Error('Execution user id or task kind mismatch')
        }
        // Provider CLIs run as this server's own user. One that can still run
        // commands or read files here could read this server's secrets.
        const provider = connection.provider
        const { capabilities } = this.adapters.get(provider)
        if (capabilities.supportsShell || capabilities.supportsFilesystem) {
            throw new Error(
                `${provider} runs are turned off until its local tools can be disabled`,
            )
        }
        const threadId = request.metadata?.memexThreadId
        return this.withConversationAdmission(
            userId,
            typeof threadId === 'string' ? threadId : undefined,
            async () => {
                if (request.conversationRestart) {
                    const existing = await this.storage.getExecutionIfExists(
                        userId,
                        request.executionId,
                        connection.capabilities,
                    )
                    if (existing) {
                        this.assertRestartRequestMatches(existing, request)
                        return existing
                    }
                }
                let releaseCapacity: () => void = () => undefined
                try {
                    return await this.createAdmitted(
                        userId,
                        request,
                        connection,
                        () => {
                            releaseCapacity = this.capacity.acquire(
                                userId,
                                taskKind,
                            )
                            return releaseCapacity
                        },
                    )
                } catch (error) {
                    releaseCapacity()
                    throw error
                }
            },
        )
    }

    private async withConversationAdmission<T>(
        userId: string,
        threadId: string | undefined,
        admit: () => Promise<T>,
    ): Promise<T> {
        if (!threadId) return admit()
        const key = `${userId}:${threadId}`
        const previous = this.conversationAdmissions.get(key)
        let release!: () => void
        const pending = new Promise<void>((resolve) => {
            release = resolve
        })
        this.conversationAdmissions.set(key, pending)
        await previous
        try {
            return await admit()
        } finally {
            release()
            if (this.conversationAdmissions.get(key) === pending) {
                this.conversationAdmissions.delete(key)
            }
        }
    }

    private assertRestartRequestMatches(
        execution: AiExecution,
        request: AiExecutionRequest,
    ): void {
        if (
            execution.connectionId !== request.connectionId ||
            execution.taskKind !== request.taskKind ||
            execution.request.metadata?.memexThreadId !==
                request.metadata?.memexThreadId ||
            !isDeepStrictEqual(execution.request.input, request.input) ||
            !isDeepStrictEqual(
                execution.request.conversationRestart,
                request.conversationRestart,
            )
        ) {
            throw new Error(
                'Execution ID was already used for a different request',
            )
        }
    }

    private async validateRestartCheckpoint(
        target: ConversationRestartTarget,
        connection: AiRuntimeConnection,
    ): Promise<void> {
        const checkpoint = target.checkpoint
        if (!checkpoint) return
        if (
            !connection.capabilities.supportsSessionResume ||
            checkpoint.capabilities.provider !== connection.provider ||
            checkpoint.capabilities.sessionStateMode !==
                connection.capabilities.sessionStateMode ||
            checkpoint.runtimeVersion !==
                connection.capabilities.runtimeVersion ||
            checkpoint.adapterVersion !== connection.capabilities.adapterVersion
        ) {
            throw new Error(
                'The provider cannot restore this conversation checkpoint',
            )
        }
        if (
            checkpoint.capabilities.sessionStateMode === 'encrypted_bundle' &&
            !checkpoint.stateBundleId
        ) {
            throw new Error(
                'The conversation checkpoint has no native state bundle',
            )
        }
        if (checkpoint.stateBundleId) {
            const home = await this.stateHomes.acquire({
                sessionId: target.currentSessionId ?? checkpoint.executionId,
                checkpoint: {
                    objectPath: checkpoint.stateBundleId,
                    generation: checkpoint.stateGeneration,
                    checksum: checkpoint.stateBundleChecksum,
                },
            })
            await home.dispose()
        }
    }

    private async createAdmitted(
        userId: string,
        request: AiExecutionRequest,
        connection: AiRuntimeConnection,
        acquireCapacity: () => () => void,
    ): Promise<AiExecution> {
        const executionRequest: AiExecutionRequest = {
            ...request,
            sourceEffectsProtocolVersion:
                parseAiExecutionSourceEffectsProtocolVersion(
                    request.sourceEffectsProtocolVersion,
                ),
        }
        if (
            connection.userId !== userId ||
            connection.id !== executionRequest.connectionId
        ) {
            throw new Error('Execution credential account mismatch')
        }
        if (connection.status !== 'connected') {
            throw new Error('Runtime connection requires authentication')
        }
        const threadId = executionRequest.metadata?.memexThreadId
        let session: AiExecutionSessionBinding
        let execution: AiExecution
        let previousRun: Promise<void> | undefined
        let releaseCapacity: () => void
        if (executionRequest.conversationRestart) {
            if (
                typeof threadId !== 'string' ||
                !threadId ||
                executionRequest.taskKind !== 'chat' ||
                executionRequest.sessionBindingId ||
                executionRequest.metadata?.restartProviderSession === true
            ) {
                throw new Error(
                    'Conversation restart requires a chat thread and a message target',
                )
            }
            const target = await this.storage.resolveConversationRestart({
                userId,
                connectionId: connection.id,
                threadId,
                messageId: executionRequest.conversationRestart.messageId,
                expectedRevision:
                    executionRequest.conversationRestart.expectedRevision,
            })
            await this.validateRestartCheckpoint(target, connection)
            // Without a checkpoint of the earlier turns, as after a move to
            // another provider, the new session gets them as text.
            if (!target.checkpoint) {
                const conversationHistory =
                    await this.storage.listConversationTurns({
                        userId,
                        memexThreadId: threadId,
                        beforeMessageId:
                            executionRequest.conversationRestart.messageId,
                    })
                if (conversationHistory.length) {
                    executionRequest.conversationHistory = conversationHistory
                }
            }
            await this.cancelActiveExecutionsForRestart(userId, threadId)
            if (this.stopping)
                throw new Error('Provider runtime is shutting down')
            releaseCapacity = acquireCapacity()
            const restarted = await this.storage.restartConversation({
                userId,
                connection,
                request: executionRequest,
                currentSessionId: target.currentSessionId,
            })
            if (!restarted.created) {
                this.assertRestartRequestMatches(
                    restarted.execution,
                    executionRequest,
                )
                releaseCapacity()
                return restarted.execution
            }
            session = restarted.session
            execution = restarted.execution
        } else {
            if (executionRequest.metadata?.restartProviderSession === true) {
                if (typeof threadId !== 'string' || !threadId) {
                    throw new Error(
                        'Provider session restart requires a Memex thread ID',
                    )
                }
                await this.cancelActiveExecutionsForRestart(userId, threadId)
            } else if (
                typeof threadId === 'string' &&
                threadId &&
                !executionRequest.sessionBindingId
            ) {
                // A chat that moves to another provider replaces its session
                // there, so the old provider's runs stop first.
                const threadConnectionId =
                    await this.storage.getThreadSessionConnectionId(
                        userId,
                        threadId,
                    )
                if (
                    threadConnectionId &&
                    threadConnectionId !== connection.id
                ) {
                    await this.cancelActiveExecutionsForRestart(
                        userId,
                        threadId,
                    )
                }
            }
            releaseCapacity = acquireCapacity()
            session = await this.storage.resolveSession({
                userId,
                connection,
                request: executionRequest,
            })
            previousRun = this.sessionRuns.get(session.id)
            if (previousRun) {
                // The native state and stable workspace must finish saving and
                // cleaning up before another execution reuses this binding.
                await previousRun
                session = await this.storage.resolveSession({
                    userId,
                    connection,
                    request: executionRequest,
                })
            }
            if (this.stopping)
                throw new Error('Provider runtime is shutting down')
            // A new provider session has not seen the chat's earlier turns.
            if (
                executionRequest.taskKind === 'chat' &&
                typeof threadId === 'string' &&
                threadId &&
                !session.nativeSessionId &&
                executionRequest.metadata?.restartProviderSession !== true
            ) {
                const conversationHistory =
                    await this.storage.listConversationTurns({
                        userId,
                        memexThreadId: threadId,
                    })
                if (conversationHistory.length) {
                    executionRequest.conversationHistory = conversationHistory
                }
            }
            execution = await this.storage.createExecution({
                request: {
                    ...executionRequest,
                    sessionBindingId: session.id,
                    metadata: {
                        ...executionRequest.metadata,
                        conversationRevision: session.conversationRevision ?? 0,
                    },
                },
                connection,
                session,
            })
        }
        let markSessionReady: () => void = () => undefined
        const sessionReady = new Promise<void>((resolve) => {
            markSessionReady = resolve
        })
        let initialChatPersistence: Promise<void> | undefined
        const persistInitialChat = () =>
            (initialChatPersistence ??= (previousRun ?? Promise.resolve()).then(
                () =>
                    this.storage.persistChatExecution({
                        execution,
                        session,
                        assistantText: '',
                        committedStateGeneration: session.stateGeneration,
                        nativeSessionId: session.nativeSessionId,
                        persistencePhase: 'initial',
                    }),
            ))
        if (!executionRequest.conversationRestart) {
            try {
                // Acceptance guarantees the message ID is durable, even when a
                // user retries before the provider finishes its answer.
                await persistInitialChat()
            } catch (error) {
                await this.storage.updateExecution({
                    userId,
                    executionId: execution.id,
                    status: 'failed',
                    error: {
                        code: 'internal_error',
                        message:
                            error instanceof Error
                                ? error.message
                                : String(error),
                        retryable: false,
                    },
                })
                throw error
            }
        }
        const admission = {
            execution,
            session,
            authority: new AbortController(),
        }
        this.admittedExecutions.set(execution.id, admission)
        this.watchConnections()
        const running = this.run(
            admission,
            persistInitialChat,
            markSessionReady,
        ).catch((error: unknown) => {
            console.error('Provider execution lifecycle failed', {
                executionId: execution.id,
                userId: execution.userId,
                error: error instanceof Error ? error.message : String(error),
            })
        })
        this.running.add(running)
        this.sessionRuns.set(session.id, running)
        this.sessionCheckpoints.set(session.id, sessionReady)
        void running.finally(() => {
            markSessionReady()
            releaseCapacity()
            this.running.delete(running)
            this.admittedExecutions.delete(execution.id)
            if (this.sessionRuns.get(session.id) === running) {
                this.sessionRuns.delete(session.id)
            }
            if (this.sessionCheckpoints.get(session.id) === sessionReady) {
                this.sessionCheckpoints.delete(session.id)
            }
        })
        return execution
    }

    async shutdown(): Promise<void> {
        this.stopping = true
        this.credentials.shutdown()
        for (const active of this.active.values()) active.process.cancel()
        await Promise.allSettled(this.running)
    }

    cancelConnection(userId: string, connectionId: string): void {
        for (const {
            execution,
            authority,
        } of this.admittedExecutions.values()) {
            if (
                execution.userId === userId &&
                execution.connectionId === connectionId
            ) {
                authority.abort(new ConnectionRevokedError())
            }
        }
    }

    // Disconnect can be committed by another replica while a CLI is silent.
    // Keep at most one batched check in flight, only while runs are admitted.
    private watchConnections(): void {
        if (this.connectionCheck) return
        if (!this.admittedExecutions.size) {
            this.failedConnectionChecks = 0
            return
        }
        this.connectionCheck = setTimeout(async () => {
            const admitted = Array.from(this.admittedExecutions.values())
            try {
                await this.verifyConnections(admitted)
                this.failedConnectionChecks = 0
            } catch (error) {
                // One slow database response must not end every running task.
                this.failedConnectionChecks += 1
                if (
                    this.failedConnectionChecks >= MAX_FAILED_CONNECTION_CHECKS
                ) {
                    for (const { authority } of admitted) authority.abort(error)
                }
            } finally {
                this.connectionCheck = undefined
                this.watchConnections()
            }
        }, 1_000)
        this.connectionCheck.unref()
    }

    private async verifyConnections(
        admitted: AdmittedExecution[],
    ): Promise<void> {
        const ids = new Set(
            admitted.map(({ execution }) => execution.connectionId),
        )
        if (!ids.size) return
        let owners: Map<string, string>
        try {
            owners = await this.storage.getAuthorizedConnectionOwners([...ids])
        } catch (error) {
            console.error('Provider connection authorization check failed', {
                connectionCount: ids.size,
                errorType: error instanceof Error ? error.name : typeof error,
            })
            throw new Error('Could not verify provider connection')
        }
        for (const { execution, authority } of admitted) {
            if (owners.get(execution.connectionId) !== execution.userId) {
                authority.abort(new ConnectionRevokedError())
            }
        }
    }

    private async verifyActiveConnection(
        active: ActiveExecution,
    ): Promise<void> {
        const admission = this.admittedExecutions.get(active.execution.id)
        if (!admission) throw new Error('Active execution not found')
        try {
            await this.verifyConnections([admission])
        } catch (error) {
            admission.authority.abort(error)
        }
        admission.authority.signal.throwIfAborted()
        if (this.active.get(active.execution.id) !== active) {
            throw new Error('Active execution not found')
        }
    }

    private async cancelActiveExecutionsForRestart(
        userId: string,
        memexThreadId: string,
    ): Promise<void> {
        const draining = new Set<Promise<void>>()
        for (const admitted of this.admittedExecutions.values()) {
            if (
                admitted.execution.userId !== userId ||
                admitted.session.memexThreadId !== memexThreadId
            ) {
                continue
            }
            this.pendingCancellations.add(admitted.execution.id)
            const active = this.active.get(admitted.execution.id)
            if (active) {
                const command = active.protocol.encodeCancel(active.execution)
                if (command) active.process.write(command)
                active.process.cancel()
            }
            const running = this.sessionRuns.get(admitted.session.id)
            if (running) draining.add(running)
        }
        await Promise.allSettled(draining)
    }

    async approve(
        userId: string,
        executionId: string,
        decision: AiExecutionApprovalDecision,
    ): Promise<void> {
        const active = this.active.get(executionId)
        if (!active || active.execution.userId !== userId) {
            throw new Error('Active execution not found')
        }
        await this.storage.decideApproval({
            executionId,
            userId,
            decision,
        })
        await this.storage.updateExecution({
            userId,
            executionId,
            status: 'running',
            expectedStatuses: ['waiting_for_approval', 'running'],
        })
        await this.events.append({
            execution: active.execution,
            payload: { type: 'approval_decided', decision },
        })
        await this.events.append({
            execution: active.execution,
            payload: { type: 'status', status: 'running' },
        })
        await this.verifyActiveConnection(active)
        active.process.write(active.protocol.encodeApproval(decision))
    }

    async cancel(userId: string, executionId: string): Promise<void> {
        const active = this.active.get(executionId)
        if (!active) {
            const execution = await this.storage.getExecution(
                userId,
                executionId,
            )
            if (
                [
                    'completed',
                    'failed',
                    'cancelled',
                    'interrupted',
                    'outcome_unknown',
                ].includes(execution.status)
            ) {
                throw new Error('Execution is already terminal')
            }
            this.pendingCancellations.add(executionId)
            return
        }
        if (active.execution.userId !== userId)
            throw new Error('Active execution not found')
        // A successful provider result can still complete during the cancellation grace period.
        this.pendingCancellations.add(executionId)
        const command = active.protocol.encodeCancel(active.execution)
        if (command) active.process.write(command)
        setTimeout(() => active.process.cancel(), 5_000).unref()
    }

    async steer(
        userId: string,
        executionId: string,
        text: string,
    ): Promise<void> {
        const active = this.active.get(executionId)
        if (!active || active.execution.userId !== userId) {
            throw new Error('Active execution not found')
        }
        await this.verifyActiveConnection(active)
        const steer = await active.protocol.prepareSteer(text)
        if (!steer) {
            throw new Error('The active provider does not support steering')
        }
        active.process.write(steer.command)
        await steer.accepted
        await this.events.append({
            execution: active.execution,
            payload: {
                type: 'user_message',
                messageId: `${executionId}:steer:${Date.now()}`,
                input: { type: 'text', text },
            },
        })
    }

    private async run(
        admission: AdmittedExecution,
        persistInitialChat: () => Promise<void>,
        markSessionReady: () => void,
    ): Promise<void> {
        const { execution } = admission
        const toolFree =
            !execution.request.mcpPolicy.memexGatewayEnabled &&
            execution.request.toolPolicy.deniedToolNames?.includes('*') === true
        const retryAuthentication =
            toolFree &&
            execution.request.taskKind === 'content_summary' &&
            execution.request.instructionProfile.id === 'content_summary'
        const retryRateLimit =
            toolFree &&
            (retryAuthentication ||
                execution.request.taskKind === 'auto_tagging')
        let authenticationRetried = false
        let rateLimitRetries = 0
        while (true) {
            try {
                await this.runAttempt(
                    admission,
                    persistInitialChat,
                    markSessionReady,
                    retryAuthentication && !authenticationRetried,
                    authenticationRetried,
                    retryRateLimit &&
                        rateLimitRetries < RATE_LIMIT_RETRY_DELAYS_MS.length,
                )
                return
            } catch (error) {
                if (error instanceof RetrySummaryAuthenticationError) {
                    authenticationRetried = true
                    console.warn(
                        '[provider-runtime] summary_authentication_retry',
                        {
                            executionId: execution.id,
                            connectionId: execution.connectionId,
                        },
                    )
                    continue
                }
                if (!(error instanceof RetryProviderRateLimitError)) throw error
                const delayMs =
                    RATE_LIMIT_RETRY_DELAYS_MS[rateLimitRetries] +
                    Math.floor(Math.random() * 1_000)
                rateLimitRetries += 1
                console.warn('[provider-runtime] rate_limit_retry', {
                    executionId: execution.id,
                    connectionId: execution.connectionId,
                    retry: rateLimitRetries,
                    delayMs,
                })
                await this.events.append({
                    execution,
                    payload: {
                        type: 'status',
                        status: 'running',
                        message: `Provider rate-limited; retrying in ${Math.ceil(delayMs / 1_000)} seconds (${rateLimitRetries}/${RATE_LIMIT_RETRY_DELAYS_MS.length}).`,
                    },
                })
                const { signal } = admission.authority
                try {
                    await delay(delayMs, undefined, { signal })
                } catch (error) {
                    // Let runAttempt record the interruption before doing any work.
                    if (!signal.aborted) throw error
                }
            }
        }
    }

    private async runAttempt(
        admission: AdmittedExecution,
        persistInitialChat: () => Promise<void>,
        markSessionReady: () => void,
        retryAuthentication: boolean,
        authenticationRetry = false,
        retryRateLimit = false,
    ): Promise<void> {
        let { execution } = admission
        const { session, authority } = admission
        const latencyStartedAt = performance.now()
        const recordAudioLatency = (phase: string, durationMs?: number) => {
            if (
                execution.request.taskKind !== 'voice_rewrite' &&
                execution.request.taskKind !== 'chat'
            )
                return
            // oxlint-disable-next-line no-console -- Structured, content-free production latency telemetry.
            console.info(
                execution.request.taskKind === 'chat'
                    ? '[provider-runtime] chat_execution_latency'
                    : '[provider-runtime] audio_execution_latency',
                {
                    executionId: execution.id,
                    provider: execution.provider,
                    phase,
                    elapsedMs: Math.round(performance.now() - latencyStartedAt),
                    ...(durationMs == null
                        ? {}
                        : { durationMs: Math.round(durationMs) }),
                },
            )
        }
        let sawNativeFrame = false
        let sawNativeDelta = false
        const leaseToken = randomUUID()
        let leaseAcquired = false
        let subscriptionLease: SubscriptionCredentialLease | undefined
        let subscriptionAuthProvider: 'codex' | 'claude' | 'muse' | undefined
        let nativeHome:
            | Awaited<ReturnType<NativeStateHomeManager['acquire']>>
            | undefined
        let workspace:
            | Awaited<ReturnType<ExecutionWorkspaceManager['acquire']>>
            | undefined
        let providerProcess: RuntimeProcessHandle | undefined
        let nativeSessionId = session.nativeSessionId
        let lastSequence = 0
        let assistantText = ''
        let rawAssistantDeltas = ''
        let rawCompletedMessage = ''
        let reasoningText = ''
        let reasoningMessageId: string | undefined
        let assistantMessageId = `${execution.id}:assistant`
        let emittedAssistantDelta = false
        // Set when streamed text fails the citation check mid-answer. The whole
        // answer is checked, and repaired where the provider can, at turn end.
        let assistantStreamPaused = false
        // The checked answer text clients have received so far. A stopped run
        // keeps it as its reply.
        let streamedAssistantText = ''
        let normalizedCitations: AiRuntimeCitation[] = []
        let sourceRegistry: ProviderExecutionSourceRegistry | undefined
        let chatPersistenceExecution = execution
        let chatPersistenceResult: AiExecutionResult | undefined
        let committedStateGeneration = session.stateGeneration
        let finalChatPersistenceCompleted = false
        let responseCompleted = false
        let issuedMcpToken = false
        let mcpProxy: ExecutionMcpProxy | undefined
        const unresolvedToolCalls = new Set<string>()
        const toolNamesById = new Map<string, string>()
        let stderrTail = ''
        let providerErrorMessage = ''
        let retryingAttempt = false
        const preparedSourceEffects = getPreparedSourceEffects(execution)
        const persistSubscriptionCredential = async (): Promise<void> => {
            await subscriptionLease?.flush()
        }
        try {
            authority.signal.throwIfAborted()
            if (this.pendingCancellations.has(execution.id)) {
                throw new Error('Execution cancelled')
            }
            await persistInitialChat()
            authority.signal.throwIfAborted()
            const stored = await this.storage.startExecutionAttempt({
                userId: execution.userId,
                connectionId: execution.connectionId,
                sessionId: session.id,
                executionId: execution.id,
                expectedGeneration: session.stateGeneration,
                leaseToken,
            })
            leaseAcquired = true
            authority.signal.throwIfAborted()
            execution = { ...execution, status: 'running' }
            lastSequence = this.events.appendLive({
                execution,
                payload: { type: 'status', status: 'running' },
            }).sequence

            sourceRegistry = new ProviderExecutionSourceRegistry(
                execution.request.sourcePackets,
            )
            const streamCitationCanonicalizer =
                new AiRuntimeCitationCanonicalizer(sourceRegistry.packets, {
                    getSourceReferenceId: (_source, index) =>
                        getAiRuntimeSourceReferenceId(index),
                })
            // Only decrypt after the lease is registered for cleanup. Each
            // attempt gets its own fresh credential, including after a retry.
            if (!session.workspaceId) {
                throw new Error('Provider session has no workspace identity')
            }
            const connectionSecret =
                this.storage.decryptConnectionCredential(stored)
            const subscriptionProvider =
                connectionSecret.connection.provider === 'codex' ||
                connectionSecret.connection.provider === 'claude' ||
                connectionSecret.connection.provider === 'muse'
                    ? connectionSecret.connection.provider
                    : undefined
            const prepareNativeHome = async (directory?: string) => {
                nativeHome = await this.stateHomes.acquire({
                    directory,
                    sessionId: session.id,
                    checkpoint: session.stateBundleId
                        ? {
                              objectPath: session.stateBundleId,
                              generation: session.stateGeneration,
                              checksum: session.stateBundleChecksum,
                          }
                        : undefined,
                })
            }
            const prepareProvider = async () => {
                if (
                    subscriptionProvider &&
                    connectionSecret.connection.authMode === 'subscription'
                ) {
                    return this.credentials.acquire({
                        userId: execution.userId,
                        connectionId: execution.connectionId,
                        connectionCredential: connectionSecret,
                        prepare: prepareNativeHome,
                        forValidation: authenticationRetry,
                    })
                }
                await prepareNativeHome()
                authority.signal.throwIfAborted()
                if (
                    connectionSecret.connection.authMode === 'subscription' &&
                    !session.stateBundleId
                ) {
                    if (!nativeHome)
                        throw new Error('Provider native home was not prepared')
                    await restoreNativeHomeBundle(
                        connectionSecret.credential,
                        nativeHome.path,
                    )
                }
            }
            // Workspace acquisition clears a session directory, so it must
            // follow the lease. Wait for both resources even if one fails so
            // cleanup cannot race the other acquisition.
            const [providerSetup, workspaceSetup] = await Promise.allSettled([
                prepareProvider(),
                this.workspaces.acquire(execution.request, {
                    workspaceId: session.workspaceId,
                }),
            ])
            if (providerSetup.status === 'fulfilled')
                subscriptionLease = providerSetup.value
            if (workspaceSetup.status === 'rejected') {
                if (providerSetup.status === 'rejected') {
                    throw new AggregateError(
                        [providerSetup.reason, workspaceSetup.reason],
                        'Provider and workspace preparation failed',
                    )
                }
                throw workspaceSetup.reason
            }
            workspace = workspaceSetup.value
            if (providerSetup.status === 'rejected') throw providerSetup.reason
            if (subscriptionLease)
                subscriptionAuthProvider = subscriptionProvider
            authority.signal.throwIfAborted()
            if (!nativeHome)
                throw new Error('Provider native home was not prepared')
            if (this.pendingCancellations.has(execution.id)) {
                throw new Error('Execution cancelled')
            }
            const adapter = this.adapters.get(execution.provider)
            let launchExecution = {
                ...execution,
                request: {
                    ...execution.request,
                    sourcePackets: sourceRegistry.packets,
                },
            }
            if (execution.request.mcpPolicy.memexGatewayEnabled) {
                const grantedScopes = ['api:read', 'api:write']
                const token = await this.storage.issueMcpToken({
                    execution,
                    scopes: grantedScopes,
                })
                issuedMcpToken = true
                mcpProxy = await ExecutionMcpProxy.start({
                    executionId: execution.id,
                    upstreamMcpUrl: this.memexMcpUrl,
                    upstreamAuthorization: `Bearer ${token}`,
                    grantedScopes,
                    registry: sourceRegistry,
                    onSourceEffect: async (effect) => {
                        lastSequence = this.events.appendLive({
                            execution,
                            payload: {
                                type: 'source_effect',
                                effect: {
                                    protocolVersion:
                                        AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION,
                                    contentEntityIds: effect.contentEntityIds,
                                    contentProcessingRequestIds:
                                        effect.contentProcessingRequestIds,
                                },
                            },
                        }).sequence
                        streamCitationCanonicalizer.replaceSources(
                            sourceRegistry!.packets,
                        )
                    },
                })
                launchExecution = {
                    ...launchExecution,
                    request: {
                        ...launchExecution.request,
                        mcpPolicy: {
                            ...execution.request.mcpPolicy,
                            servers: [
                                {
                                    id: 'memex',
                                    name: 'Memex',
                                    transport: 'http',
                                    url: mcpProxy.url,
                                    enabled: true,
                                    grantedScopes,
                                    metadata: {
                                        headers: {
                                            Authorization:
                                                mcpProxy.authorizationHeader,
                                        },
                                    },
                                },
                            ],
                        },
                    },
                }
            }
            // Native home restoration, refresh and MCP setup can all take time.
            authority.signal.throwIfAborted()
            await this.verifyConnections([admission])
            authority.signal.throwIfAborted()
            const launchCredential = subscriptionLease ?? connectionSecret
            const protocol = adapter.createSession({
                connection: launchCredential.connection,
                execution: launchExecution,
                session,
                nativeHome: nativeHome.path,
                workspace: workspace.path,
                credential: launchCredential.credential,
            })
            const processTimeoutMs = 30 * 60_000
            if (this.pendingCancellations.has(execution.id)) {
                throw new Error('Execution cancelled')
            }
            const providerStartedAt = performance.now()
            recordAudioLatency('provider_start')
            const process = await this.processes.start({
                executionId: execution.id,
                userId: execution.userId,
                provider: execution.provider,
                nativeHome: nativeHome.path,
                process: {
                    ...protocol.launchSpec,
                    signal: subscriptionLease
                        ? combineSignals(
                              authority.signal,
                              subscriptionLease.signal,
                          )
                        : authority.signal,
                },
                timeoutMs: processTimeoutMs,
            })
            providerProcess = process
            this.active.set(execution.id, {
                execution,
                protocol,
                process,
                session,
            })
            if (this.pendingCancellations.has(execution.id)) {
                const command = protocol.encodeCancel(execution)
                if (command) process.write(command)
                process.cancel()
            }

            // Starts the answer again, and tells clients to clear text that
            // already streamed but was not the final answer.
            const resetAssistantAnswer = () => {
                if (emittedAssistantDelta) {
                    lastSequence = this.events.appendLive({
                        execution,
                        payload: {
                            type: 'message_reset',
                            messageId: assistantMessageId,
                        },
                    }).sequence
                }
                rawAssistantDeltas = ''
                rawCompletedMessage = ''
                emittedAssistantDelta = false
                assistantStreamPaused = false
                streamedAssistantText = ''
                streamCitationCanonicalizer.reset()
            }
            const registeredSources = sourceRegistry
            const canonicalizeAnswer = (
                rawText: string,
                options: { requireCoverage?: boolean } = {},
            ) => {
                const groundingRequired =
                    options.requireCoverage !== false &&
                    execution.request.metadata?.requiresFullContentGrounding ===
                        true &&
                    registeredSources.packets.length > 0
                const citationCanonicalizer =
                    new AiRuntimeCitationCanonicalizer(
                        registeredSources.packets,
                        {
                            getSourceReferenceId: (_source, index) =>
                                getAiRuntimeSourceReferenceId(index),
                            requireCitation: groundingRequired,
                            requireSentenceLevelCitations:
                                groundingRequired &&
                                execution.request.resultContract.type ===
                                    'text',
                        },
                    )
                citationCanonicalizer.append(rawText)
                return citationCanonicalizer.finish()
            }
            // Request at most one citation repair turn if the provider supports it.
            // The final check can keep an answer with incomplete citation coverage.
            let citationRepairRequested = false
            let terminalStatus:
                | 'completed'
                | 'failed'
                | 'cancelled'
                | 'interrupted'
                | undefined
            for await (const output of process.output) {
                authority.signal.throwIfAborted()
                if (output.channel !== 'stdout') {
                    stderrTail = `${stderrTail}\n${output.line}`.slice(-4_000)
                    continue
                }
                const frame = parseProviderFrame(output.line)
                if (frame === undefined) continue
                if (!sawNativeFrame) {
                    sawNativeFrame = true
                    recordAudioLatency('first_native_frame_observed')
                }
                const normalized = protocol.handleFrame(frame)
                for (const outbound of normalized.outboundMessages ?? []) {
                    process.write(outbound)
                }
                if (normalized.nativeSessionId) {
                    nativeSessionId = normalized.nativeSessionId
                }
                if (normalized.terminalStatus) {
                    terminalStatus = normalized.terminalStatus
                }
                for (const payload of normalized.events) {
                    if (payload.type === 'error') {
                        providerErrorMessage = payload.error.message
                        // Publish the error after credential capture and failure
                        // classification so clients receive the durable outcome.
                        continue
                    }
                    if (payload.type === 'reasoning_delta') {
                        if (!payload.text) continue
                        // Separate reasoning segments the same way live and
                        // after reload.
                        const text =
                            reasoningText &&
                            payload.messageId !== reasoningMessageId
                                ? `\n\n${payload.text}`
                                : payload.text
                        reasoningMessageId = payload.messageId
                        reasoningText += text
                        this.events.bufferMessageDelta({
                            execution,
                            payload: { ...payload, text },
                        })
                        continue
                    }
                    let toolFailure: ProviderToolExecutionError | undefined
                    if (payload.type === 'approval_requested') {
                        await this.storage.updateExecution({
                            userId: execution.userId,
                            executionId: execution.id,
                            status: 'waiting_for_approval',
                        })
                        lastSequence = (
                            await this.events.append({
                                execution,
                                payload: {
                                    type: 'status',
                                    status: 'waiting_for_approval',
                                },
                            })
                        ).sequence
                    }
                    if (payload.type === 'tool_call_started') {
                        unresolvedToolCalls.add(payload.toolCall.id)
                        toolNamesById.set(
                            payload.toolCall.id,
                            payload.toolCall.name,
                        )
                        resetAssistantAnswer()
                    } else if (payload.type === 'tool_call_completed') {
                        unresolvedToolCalls.delete(payload.result.toolCallId)
                        // A failed tool result goes back to the model, which
                        // can correct its call. Only a failure of the MCP
                        // transport itself ends the run.
                        const transportFailure =
                            payload.result.status !== 'completed'
                                ? mcpProxy?.takeTransportFailure()
                                : undefined
                        if (transportFailure) {
                            const failureMessage =
                                payload.result.error?.message ??
                                `Provider tool ${payload.result.toolCallId} ended with status ${payload.result.status}`
                            const toolName =
                                toolNamesById.get(payload.result.toolCallId) ??
                                ''
                            toolFailure = new ProviderToolExecutionError(
                                /mcp/i.test(`${toolName} ${failureMessage}`)
                                    ? 'mcp_failed'
                                    : 'tool_failed',
                                `${failureMessage} (${transportFailure})`,
                            )
                        }
                    }
                    if (
                        payload.type === 'message_delta' ||
                        payload.type === 'message_completed'
                    ) {
                        if (payload.phase === 'commentary') {
                            if (
                                payload.type === 'message_completed' &&
                                payload.text.trim()
                            ) {
                                lastSequence = this.events.appendLive({
                                    execution,
                                    payload: {
                                        type: 'activity',
                                        title: 'Thinking',
                                        detail: payload.text,
                                    },
                                }).sequence
                            }
                            continue
                        }
                        if (payload.messageId !== assistantMessageId) {
                            resetAssistantAnswer()
                        }
                        assistantMessageId = payload.messageId
                    }
                    if (payload.type === 'message_delta') {
                        if (!sawNativeDelta) {
                            sawNativeDelta = true
                            recordAudioLatency('first_native_delta_observed')
                        }
                        rawAssistantDeltas += payload.text
                        // A provider that classifies its text streams only its
                        // declared final answer. Unclassified text from other
                        // providers streams now and is reset if a tool call or
                        // another message follows.
                        const streamsNow = protocol.classifiesMessagePhases
                            ? payload.phase === 'final_answer'
                            : payload.phase === undefined
                        if (!streamsNow || assistantStreamPaused) continue
                        let text: string
                        try {
                            text = streamCitationCanonicalizer.append(
                                payload.text,
                            )
                        } catch (error) {
                            if (
                                !(
                                    error instanceof
                                    AiRuntimeCitationValidationError
                                )
                            ) {
                                throw error
                            }
                            // Clear what streamed and send the checked answer
                            // when the turn ends.
                            if (emittedAssistantDelta) {
                                lastSequence = this.events.appendLive({
                                    execution,
                                    payload: {
                                        type: 'message_reset',
                                        messageId: assistantMessageId,
                                    },
                                }).sequence
                            }
                            emittedAssistantDelta = false
                            assistantStreamPaused = true
                            streamedAssistantText = ''
                            streamCitationCanonicalizer.reset()
                            continue
                        }
                        if (text) {
                            this.events.bufferMessageDelta({
                                execution,
                                payload: { ...payload, text },
                            })
                            emittedAssistantDelta = true
                            streamedAssistantText += text
                        }
                        continue
                    }
                    if (payload.type === 'message_completed') {
                        rawCompletedMessage = payload.text
                        continue
                    }
                    let sourceAwarePayload = payload
                    if (
                        payload.type === 'tool_call_completed' &&
                        payload.result.status === 'completed'
                    ) {
                        streamCitationCanonicalizer.replaceSources(
                            sourceRegistry.packets,
                        )
                        sourceAwarePayload = {
                            ...payload,
                            result: {
                                ...payload.result,
                                stateChanges: mergeExecutionStateChanges(
                                    payload.result.stateChanges,
                                    mergeExecutionStateChanges(
                                        preparedSourceEffects,
                                        sourceRegistry.getCumulativeStateChanges(),
                                    ),
                                ),
                            },
                        }
                    }
                    const clientPayload =
                        sourceAwarePayload.type === 'tool_call_started'
                            ? {
                                  ...sourceAwarePayload,
                                  toolCall:
                                      canonicalizeAiRuntimeReferenceHandlesInValue(
                                          sourceAwarePayload.toolCall,
                                          sourceRegistry.packets,
                                      ),
                              }
                            : sourceAwarePayload.type === 'tool_call_completed'
                              ? {
                                    ...sourceAwarePayload,
                                    result: canonicalizeAiRuntimeReferenceHandlesInValue(
                                        sourceAwarePayload.result,
                                        sourceRegistry.packets,
                                    ),
                                }
                              : sourceAwarePayload
                    const eventInput = {
                        execution,
                        payload: clientPayload,
                    }
                    // Approval and artifact records must exist before clients
                    // can act on them. Other events can be saved after delivery.
                    lastSequence = (
                        clientPayload.type === 'approval_requested' ||
                        clientPayload.type === 'artifact_created'
                            ? await this.events.append(eventInput)
                            : this.events.appendLive(eventInput)
                    ).sequence
                    if (toolFailure) {
                        throw toolFailure
                    }
                }
                if (
                    terminalStatus === 'completed' &&
                    !citationRepairRequested &&
                    !providerErrorMessage &&
                    unresolvedToolCalls.size === 0
                ) {
                    const rawText = rawCompletedMessage.trim()
                        ? rawCompletedMessage
                        : rawAssistantDeltas
                    let rejection: AiRuntimeCitationValidationError | undefined
                    if (rawText.trim()) {
                        try {
                            canonicalizeAnswer(rawText)
                        } catch (error) {
                            if (
                                !(
                                    error instanceof
                                    AiRuntimeCitationValidationError
                                )
                            ) {
                                throw error
                            }
                            rejection = error
                        }
                    }
                    const repairCommand = rejection
                        ? protocol.prepareFollowUpTurn?.(
                              buildCitationRepairPrompt(
                                  rejection.message,
                                  registeredSources.packets.length,
                              ),
                          )
                        : undefined
                    if (rejection && repairCommand) {
                        citationRepairRequested = true
                        console.warn(
                            '[provider-runtime] citation_repair_requested',
                            {
                                executionId: execution.id,
                                reason: rejection.reason,
                                message: rejection.message,
                            },
                        )
                        terminalStatus = undefined
                        resetAssistantAnswer()
                        process.write(repairCommand)
                        continue
                    }
                }
                if (terminalStatus) {
                    process.cancel()
                    break
                }
            }
            recordAudioLatency(
                'provider_output_finished',
                performance.now() - providerStartedAt,
            )
            const exit = terminalStatus ? undefined : await process.wait()
            authority.signal.throwIfAborted()
            if (exit?.timedOut) {
                throw new Error(
                    `Provider runtime timed out after ${processTimeoutMs} ms`,
                )
            }
            if (!terminalStatus) {
                terminalStatus = exit?.code === 0 ? 'completed' : 'failed'
            }
            if (unresolvedToolCalls.size > 0) {
                throw new Error(
                    `Provider runtime ended with unresolved tool calls: ${[
                        ...unresolvedToolCalls,
                    ].join(', ')}`,
                )
            }
            if (terminalStatus !== 'completed' || providerErrorMessage) {
                throw new Error(
                    terminalStatus === 'cancelled'
                        ? 'Execution cancelled'
                        : providerErrorMessage ||
                              stderrTail.trim() ||
                              `Provider runtime exited with code ${String(exit?.code)}`,
                )
            }

            const rawAssistantText = rawCompletedMessage.trim()
                ? rawCompletedMessage
                : rawAssistantDeltas
            if (!rawAssistantText.trim()) {
                throw new AiRuntimeCitationValidationError(
                    'empty_result',
                    'Provider returned an empty final result',
                )
            }
            if (
                execution.request.metadata?.requiresFullContentGrounding ===
                    true &&
                sourceRegistry.packets.length === 0
            ) {
                throw new AiRuntimeCitationValidationError(
                    'missing_citation',
                    'The request required full-content grounding, but no full-content source was registered',
                )
            }
            let canonicalized: AiRuntimeCitationCanonicalizationResult
            try {
                canonicalized = canonicalizeAnswer(rawAssistantText)
            } catch (error) {
                if (
                    !(error instanceof AiRuntimeCitationValidationError) ||
                    error.reason !== 'missing_citation'
                ) {
                    throw error
                }
                // Uncited sentences are less grounded, never wrongly cited:
                // the answer stays and keeps the citations it has.
                console.warn(
                    '[provider-runtime] citation_coverage_incomplete',
                    {
                        executionId: execution.id,
                        message: error.message,
                        repairRequested: citationRepairRequested,
                    },
                )
                canonicalized = canonicalizeAnswer(rawAssistantText, {
                    requireCoverage: false,
                })
            }
            assistantText = canonicalized.text
            normalizedCitations = buildNormalizedCitations({
                executionId: execution.id,
                canonicalized,
            })
            const validatedOutput: AiExecutionResult['output'] =
                execution.request.resultContract.type === 'json'
                    ? {
                          type: 'structured',
                          value: parseStructuredResult(assistantText),
                      }
                    : { type: 'text', text: assistantText }
            console.warn('[provider-runtime] citation_validated', {
                executionId: execution.id,
                droppedMarkers: canonicalized.droppedMarkers.map(
                    (marker) => marker.reason,
                ),
                sourceCount: sourceRegistry.packets.length,
                citationCount: normalizedCitations.length,
                citedSourceCount: new Set(
                    normalizedCitations.map((citation) => citation.sourceId),
                ).size,
            })

            for (const citation of normalizedCitations) {
                this.events.appendLive({
                    execution,
                    payload: { type: 'citation', citation },
                })
            }
            if (!emittedAssistantDelta) {
                this.events.appendLive({
                    execution,
                    payload: {
                        type: 'message_delta',
                        messageId: assistantMessageId,
                        text: assistantText,
                    },
                })
            }
            // This ends the user's response. Durable execution completion still
            // waits for storage so other consumers can rely on the checkpoint.
            lastSequence = this.events.appendLive({
                execution,
                payload: {
                    type: 'message_completed',
                    messageId: assistantMessageId,
                    text: assistantText,
                },
            }).sequence
            responseCompleted = true

            await process.wait()
            const flushStartedAt = performance.now()
            lastSequence =
                (await this.events.flush(execution.id)) ?? lastSequence
            recordAudioLatency(
                'event_queue_drained',
                performance.now() - flushStartedAt,
            )

            const checkpointStartedAt = performance.now()
            authority.signal.throwIfAborted()
            await this.storage.updateExecution({
                userId: execution.userId,
                executionId: execution.id,
                status: 'checkpointing',
            })
            await persistSubscriptionCredential()
            if (authenticationRetry)
                await subscriptionLease?.confirmValidation()
            if (
                session.capabilities.supportsSessionResume &&
                !nativeSessionId
            ) {
                throw new Error(
                    'Provider checkpoint is missing its native session ID',
                )
            }
            const checkpoint = await nativeHome.capture(
                session.stateGeneration + 1,
                subscriptionAuthProvider === 'codex'
                    ? ['auth.json', 'credential-recovery.json']
                    : subscriptionAuthProvider === 'claude'
                      ? ['.credentials.json', 'credential-recovery.json']
                      : subscriptionAuthProvider === 'muse'
                        ? ['.config/muse/auth.json', 'credential-recovery.json']
                        : undefined,
                workspace.path,
            )
            authority.signal.throwIfAborted()
            await this.storage.commitCheckpoint({
                sessionId: session.id,
                executionId: execution.id,
                expectedGeneration: session.stateGeneration,
                leaseToken,
                nativeSessionId,
                stateBundlePath: checkpoint.objectPath,
                stateBundleChecksum: checkpoint.checksum,
                lastSequence,
            })
            leaseAcquired = false
            markSessionReady()
            lastSequence = (
                await this.events.append({
                    execution,
                    payload: {
                        type: 'checkpoint_created',
                        stateGeneration: checkpoint.generation,
                        stateBundleId: checkpoint.objectPath,
                        nativeSessionId,
                    },
                })
            ).sequence
            recordAudioLatency(
                'checkpoint_saved',
                performance.now() - checkpointStartedAt,
            )
            const result: AiExecutionResult = {
                version: 1,
                executionId: execution.id,
                status: 'completed',
                output: validatedOutput,
                citations: normalizedCitations,
                artifacts: [],
                stateChanges: mergeExecutionStateChanges(
                    preparedSourceEffects,
                    sourceRegistry.getCumulativeStateChanges(),
                ),
                nativeSessionId,
                committedStateGeneration: checkpoint.generation,
            }
            const finalPersistenceStartedAt = performance.now()
            await persistInitialChat()
            await this.storage.persistChatExecution({
                execution,
                session,
                assistantText,
                reasoningText,
                result,
                committedStateGeneration: checkpoint.generation,
                nativeSessionId,
                persistencePhase: 'final',
                sourceEffects: mergeExecutionStateChanges(
                    preparedSourceEffects,
                    sourceRegistry.getCumulativeStateChanges(),
                ),
            })
            recordAudioLatency(
                'rewrite_saved',
                performance.now() - finalPersistenceStartedAt,
            )
            finalChatPersistenceCompleted = true
            chatPersistenceResult = result
            committedStateGeneration = checkpoint.generation
            authority.signal.throwIfAborted()
            lastSequence = (
                await this.events.append({
                    execution,
                    payload: { type: 'completed', result },
                })
            ).sequence
            await this.events.flush(execution.id)
            await this.storage.updateExecution({
                userId: execution.userId,
                executionId: execution.id,
                status: 'completed',
                result,
            })
            recordAudioLatency('completed')
        } catch (error) {
            recordAudioLatency('failed')
            providerProcess?.cancel()
            await providerProcess?.wait().catch(() => undefined)
            let effectiveError = error
            try {
                await persistSubscriptionCredential()
            } catch (credentialError) {
                effectiveError = credentialError
            }
            if (authority.signal.aborted)
                effectiveError = authority.signal.reason
            const revoked = effectiveError instanceof ConnectionRevokedError
            const message =
                effectiveError instanceof Error
                    ? effectiveError.message
                    : String(effectiveError)
            const cancelled =
                message === 'Execution cancelled' ||
                this.pendingCancellations.has(execution.id)
            const outcomeUnknown =
                !revoked && !cancelled && unresolvedToolCalls.size > 0
            const classified = classifyExecutionFailure(
                effectiveError,
                stderrTail,
                providerErrorMessage,
            )
            if (
                retryRateLimit &&
                !authority.signal.aborted &&
                !cancelled &&
                !outcomeUnknown &&
                !responseCompleted &&
                !this.pendingCancellations.has(execution.id) &&
                classified.code === 'rate_limited' &&
                classified.retryable
            ) {
                retryingAttempt = true
                throw new RetryProviderRateLimitError()
            }
            if (
                retryAuthentication &&
                !authority.signal.aborted &&
                !cancelled &&
                !outcomeUnknown &&
                !responseCompleted &&
                !this.pendingCancellations.has(execution.id) &&
                classified.status === 'waiting_for_authentication'
            ) {
                // Dispose the failed process/home before runAttempt reloads the
                // same connection. Do not emit a terminal event or disable it yet.
                retryingAttempt = true
                throw new RetrySummaryAuthenticationError()
            }
            const status = revoked
                ? 'interrupted'
                : cancelled
                  ? 'cancelled'
                  : outcomeUnknown
                    ? 'outcome_unknown'
                    : classified.status
            const executionError = {
                code: revoked
                    ? ('connection_revoked' as const)
                    : cancelled
                      ? ('cancelled' as const)
                      : outcomeUnknown
                        ? ('outcome_unknown' as const)
                        : classified.code,
                // A stop is not a failure: keep the provider's exit log out of it.
                message: revoked
                    ? message
                    : cancelled
                      ? 'Execution cancelled'
                      : outcomeUnknown
                        ? `${classified.message} One or more tool outcomes are unknown; review before retrying.`
                        : classified.message,
                retryable:
                    !revoked &&
                    !cancelled &&
                    !outcomeUnknown &&
                    classified.retryable,
            }
            const failedExecution: AiExecution = {
                ...execution,
                status,
                error: executionError,
                updatedAt: new Date().toISOString(),
                finishedAt: new Date().toISOString(),
            }
            if (effectiveError instanceof AiRuntimeCitationValidationError) {
                console.warn('[provider-runtime] citation_rejected', {
                    executionId: execution.id,
                    reason: effectiveError.reason,
                    message: effectiveError.message,
                    sourceCount: sourceRegistry?.packets.length ?? 0,
                })
            }
            if (responseCompleted) {
                console.error('Provider response finalization failed', {
                    executionId: execution.id,
                    error: message,
                })
            } else {
                // A stopped run keeps the answer text that already streamed.
                assistantText = cancelled ? streamedAssistantText : ''
                normalizedCitations = []
            }
            chatPersistenceExecution = failedExecution
            chatPersistenceResult = undefined
            await this.storage.updateExecution({
                userId: execution.userId,
                executionId: execution.id,
                status,
                error: executionError,
            })
            if (
                status === 'waiting_for_authentication' ||
                status === 'waiting_for_quota'
            ) {
                await this.events.append({
                    execution,
                    payload: { type: 'status', status },
                })
            }
            await this.events.append({
                execution,
                payload: {
                    type: 'error',
                    error: executionError,
                },
            })
            await this.events.flush(execution.id)
            if (subscriptionLease && status === 'waiting_for_authentication') {
                await subscriptionLease.requireReauthentication()
            }
        } finally {
            try {
                if (!finalChatPersistenceCompleted && !retryingAttempt) {
                    await persistInitialChat()
                    await this.storage.persistChatExecution({
                        execution: chatPersistenceExecution,
                        session,
                        assistantText,
                        reasoningText,
                        result: chatPersistenceResult,
                        committedStateGeneration,
                        nativeSessionId,
                        persistencePhase: 'final',
                        sourceEffects: mergeExecutionStateChanges(
                            preparedSourceEffects,
                            sourceRegistry?.getCumulativeStateChanges() ?? {},
                        ),
                    })
                }
            } finally {
                this.active.delete(execution.id)
                if (!retryingAttempt)
                    this.pendingCancellations.delete(execution.id)
                providerProcess?.cancel()
                await providerProcess?.wait().catch(() => undefined)
                await mcpProxy?.close().catch(() => undefined)
                if (leaseAcquired) {
                    await this.storage
                        .releaseSessionLease({
                            sessionId: session.id,
                            executionId: execution.id,
                            leaseToken,
                        })
                        .catch(() => undefined)
                }
                await workspace?.dispose().catch(() => undefined)
                await nativeHome?.dispose().catch(() => undefined)
                try {
                    if (issuedMcpToken) {
                        await this.storage
                            .revokeMcpTokens(execution.id)
                            .catch((error: unknown) => {
                                // Report even if closing the lease also fails.
                                console.error(
                                    'Provider MCP token revocation failed',
                                    {
                                        executionId: execution.id,
                                        errorType:
                                            error instanceof Error
                                                ? error.name
                                                : typeof error,
                                    },
                                )
                                throw new Error(
                                    'Provider MCP token revocation failed',
                                    {
                                        cause: error,
                                    },
                                )
                            })
                    }
                } finally {
                    await subscriptionLease?.close().catch((closeError) => {
                        // Credential capture was already attempted before classifying
                        // the outcome. Do not replace that outcome (or its retry).
                        if (subscriptionAuthenticationFailure(closeError)) {
                            console.warn(
                                '[provider-runtime] credential_cleanup_authentication_failed',
                                {
                                    executionId: execution.id,
                                },
                            )
                            return
                        }
                        throw closeError
                    })
                }
            }
        }
    }
}
