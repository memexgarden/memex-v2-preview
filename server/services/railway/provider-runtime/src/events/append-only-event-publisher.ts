import { randomUUID } from 'node:crypto'
import type {
    AiExecution,
    AiExecutionEvent,
    AiExecutionEventPayload,
} from '../types'
import { AiRuntimeStorage } from '../storage/ai-runtime-storage'

type EventListener = (event: AiExecutionEvent) => void
type MessageDeltaPayload = Extract<
    AiExecutionEventPayload,
    { type: 'message_delta' | 'reasoning_delta' }
>

interface EventAppendInput {
    execution: AiExecution
    payload: AiExecutionEventPayload
    providerEventId?: string
}

const STREAM_DELTA_FLUSH_INTERVAL_MS = 32

interface PendingMessageDelta {
    execution: AiExecution
    payload: MessageDeltaPayload
    providerEventId?: string
    timeout: ReturnType<typeof setTimeout>
}

export interface AppendOnlyEventPublisher {
    append(params: EventAppendInput): Promise<AiExecutionEvent>
    appendLive(params: EventAppendInput): AiExecutionEvent
    bufferMessageDelta(params: {
        execution: AiExecution
        payload: MessageDeltaPayload
        providerEventId?: string
    }): void
    flush(executionId: string): Promise<number | undefined>
    listAfter(
        userId: string,
        executionId: string,
        sequence: number,
    ): Promise<AiExecutionEvent[]>
    subscribe(executionId: string, listener: EventListener): () => void
}

export class DurableEventPublisher implements AppendOnlyEventPublisher {
    private readonly listeners = new Map<string, Set<EventListener>>()
    private readonly pendingMessageDeltas = new Map<
        string,
        PendingMessageDelta
    >()
    private readonly persistenceTails = new Map<string, Promise<number>>()
    private readonly lastSequences = new Map<string, number>()
    private readonly persistenceFailures = new Set<string>()
    private readonly audioDeltaPersistenceTimings = new Map<
        string,
        { batches: number; queueWaitMs: number; persistenceMs: number }
    >()
    private readonly liveEvents = new Map<
        string,
        Map<number, AiExecutionEvent>
    >()

    constructor(private readonly storage: AiRuntimeStorage) {}

    async append(params: EventAppendInput): Promise<AiExecutionEvent> {
        this.dispatchPendingMessageDelta(params.execution.id)
        return this.enqueueEvent(params, false).persisted
    }

    appendLive(params: EventAppendInput): AiExecutionEvent {
        this.dispatchPendingMessageDelta(params.execution.id)
        return this.enqueueEvent(params, true).liveEvent
    }

    bufferMessageDelta(params: {
        execution: AiExecution
        payload: MessageDeltaPayload
        providerEventId?: string
    }): void {
        let pending = this.pendingMessageDeltas.get(params.execution.id)
        if (
            pending &&
            (pending.payload.type !== params.payload.type ||
                pending.payload.messageId !== params.payload.messageId)
        ) {
            this.dispatchPendingMessageDelta(params.execution.id)
            pending = undefined
        }
        if (pending) {
            pending.payload = {
                ...pending.payload,
                text: pending.payload.text + params.payload.text,
            }
            return
        }

        const timeout = setTimeout(() => {
            this.dispatchPendingMessageDelta(params.execution.id)
        }, STREAM_DELTA_FLUSH_INTERVAL_MS)
        this.pendingMessageDeltas.set(params.execution.id, {
            execution: params.execution,
            payload: params.payload,
            providerEventId: params.providerEventId,
            timeout,
        })
    }

    async flush(executionId: string): Promise<number | undefined> {
        this.dispatchPendingMessageDelta(executionId)
        const persistence = this.persistenceTails.get(executionId)
        if (!persistence) return undefined
        const sequence = await persistence
        if (this.persistenceTails.get(executionId) === persistence) {
            this.persistenceTails.delete(executionId)
            const timings = this.audioDeltaPersistenceTimings.get(executionId)
            if (timings) {
                // oxlint-disable-next-line no-console -- Structured, content-free production latency telemetry.
                console.info(
                    '[provider-runtime] audio_delta_persistence_latency',
                    {
                        executionId,
                        batches: timings.batches,
                        totalQueueWaitMs: Math.round(timings.queueWaitMs),
                        totalPersistenceMs: Math.round(timings.persistenceMs),
                    },
                )
                this.audioDeltaPersistenceTimings.delete(executionId)
            }
        }
        return sequence
    }

    private dispatchPendingMessageDelta(executionId: string): void {
        const pending = this.pendingMessageDeltas.get(executionId)
        if (!pending) return
        clearTimeout(pending.timeout)
        this.pendingMessageDeltas.delete(executionId)

        this.enqueueEvent(
            {
                execution: pending.execution,
                payload: pending.payload,
                providerEventId: pending.providerEventId,
            },
            true,
        )
    }

    private enqueueEvent(
        params: EventAppendInput,
        publishImmediately: boolean,
    ): { liveEvent: AiExecutionEvent; persisted: Promise<AiExecutionEvent> } {
        const executionId = params.execution.id

        const sequence = (this.lastSequences.get(executionId) ?? 0) + 1
        this.lastSequences.set(executionId, sequence)
        const liveEvent: AiExecutionEvent = {
            version: 1,
            id: randomUUID(),
            executionId,
            sequence,
            occurredAt: new Date().toISOString(),
            provider: params.execution.provider,
            ...params.payload,
        }
        if (publishImmediately) {
            const executionLiveEvents =
                this.liveEvents.get(executionId) ??
                new Map<number, AiExecutionEvent>()
            executionLiveEvents.set(sequence, liveEvent)
            this.liveEvents.set(executionId, executionLiveEvents)
            this.publish(liveEvent)
        }

        const previous = this.persistenceTails.get(executionId)
        const queuedAt = performance.now()
        if (params.execution.request.taskKind === 'voice_rewrite') {
            if (!this.audioDeltaPersistenceTimings.has(executionId)) {
                this.audioDeltaPersistenceTimings.set(executionId, {
                    batches: 0,
                    queueWaitMs: 0,
                    persistenceMs: 0,
                })
            }
        }
        const persistence = (previous ?? Promise.resolve(sequence - 1)).then(
            async () => {
                const persistenceStartedAt = performance.now()
                const timings =
                    this.audioDeltaPersistenceTimings.get(executionId)
                if (timings) {
                    timings.batches += 1
                    timings.queueWaitMs += persistenceStartedAt - queuedAt
                }
                const persisted = await this.persist(params)
                if (timings) {
                    timings.persistenceMs +=
                        performance.now() - persistenceStartedAt
                }
                if (persisted.sequence !== sequence) {
                    throw new Error(
                        `AI runtime event sequence mismatch: expected ${sequence}, received ${persisted.sequence}`,
                    )
                }
                const currentLiveEvents = this.liveEvents.get(executionId)
                currentLiveEvents?.delete(sequence)
                if (currentLiveEvents?.size === 0) {
                    this.liveEvents.delete(executionId)
                }
                if (!publishImmediately) this.publish(persisted)
                return persisted
            },
        )
        this.trackPersistence(
            executionId,
            persistence.then((event) => event.sequence),
        )
        return { liveEvent, persisted: persistence }
    }

    private trackPersistence(
        executionId: string,
        persistence: Promise<number>,
    ): void {
        this.persistenceTails.set(executionId, persistence)
        void persistence.catch((error: unknown) => {
            if (this.persistenceFailures.has(executionId)) return
            this.persistenceFailures.add(executionId)
            console.error('Provider event persistence failed', {
                executionId,
                error: error instanceof Error ? error.message : String(error),
            })
        })
    }

    private async persist(params: {
        execution: AiExecution
        payload: AiExecutionEventPayload
        providerEventId?: string
    }): Promise<AiExecutionEvent> {
        if (params.payload.type === 'approval_requested') {
            await this.storage.createApproval({
                execution: params.execution,
                sessionGeneration:
                    params.execution.request.expectedStateGeneration ?? 0,
                approval: params.payload.approval,
            })
        } else if (params.payload.type === 'artifact_created') {
            await this.storage.createArtifact({
                execution: params.execution,
                artifact: params.payload.artifact,
            })
        }
        return this.storage.appendEvent({
            execution: params.execution,
            payload: params.payload,
            providerEventId: params.providerEventId,
        })
    }

    private publish(event: AiExecutionEvent): void {
        for (const listener of this.listeners.get(event.executionId) ?? []) {
            listener(event)
        }
    }

    async listAfter(
        userId: string,
        executionId: string,
        sequence: number,
    ): Promise<AiExecutionEvent[]> {
        const persisted = await this.storage.listEvents(
            userId,
            executionId,
            sequence,
        )
        const persistedSequences = new Set(
            persisted.map((event) => event.sequence),
        )
        const live = Array.from(
            this.liveEvents.get(executionId)?.values() ?? [],
        )
            .filter(
                (event) =>
                    event.sequence > sequence &&
                    !persistedSequences.has(event.sequence),
            )
            .sort((left, right) => left.sequence - right.sequence)
        return [...persisted, ...live].sort(
            (left, right) => left.sequence - right.sequence,
        )
    }

    subscribe(executionId: string, listener: EventListener): () => void {
        const listeners =
            this.listeners.get(executionId) ?? new Set<EventListener>()
        listeners.add(listener)
        this.listeners.set(executionId, listeners)
        return () => {
            listeners.delete(listener)
            if (!listeners.size) this.listeners.delete(executionId)
        }
    }
}
