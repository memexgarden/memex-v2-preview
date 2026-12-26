import { randomUUID } from "node:crypto";
import { Effect, type Scope } from "effect";
import type { AiExecution, AiExecutionEvent } from "../../core/types";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import type {
  AiRuntimeStorageInterface,
  EventListener,
  MessageDeltaPayload,
  EventAppendInput,
  AppendOnlyEventPublisher,
} from "../types";

const STREAM_DELTA_FLUSH_INTERVAL_MS = 32;

interface PendingMessageDelta {
  execution: AiExecution;
  payload: MessageDeltaPayload;
  providerEventId?: string;
  timeout: ReturnType<typeof setTimeout>;
}

export class DurableEventPublisher implements AppendOnlyEventPublisher {
  private readonly listeners = new Map<string, Set<EventListener>>();
  private readonly pendingMessageDeltas = new Map<
    string,
    PendingMessageDelta
  >();
  /** How many parts of a run can still publish its events. */
  private readonly publishingParts = new Map<string, number>();
  private readonly persistenceTails = new Map<string, Promise<number>>();
  private readonly lastSequences = new Map<string, number>();
  private readonly persistenceFailures = new Set<string>();
  private readonly audioDeltaPersistenceTimings = new Map<
    string,
    { batches: number; queueWaitMs: number; persistenceMs: number }
  >();
  private readonly liveEvents = new Map<
    string,
    Map<number, AiExecutionEvent>
  >();

  constructor(
    private readonly storage: Pick<
      AiRuntimeStorageInterface,
      "appendEvent" | "createApproval" | "createArtifact" | "listEvents"
    >,
    /** Its end stops the waits for the last save of finished runs. */
    private readonly scope: Scope.Scope,
  ) {}

  async append(params: EventAppendInput): Promise<AiExecutionEvent> {
    this.dispatchPendingMessageDelta(params.execution.id);
    return this.enqueueEvent(params, false).persisted;
  }

  appendLive(params: EventAppendInput): AiExecutionEvent {
    this.dispatchPendingMessageDelta(params.execution.id);
    return this.enqueueEvent(params, true).liveEvent;
  }

  bufferMessageDelta(params: {
    execution: AiExecution;
    payload: MessageDeltaPayload;
    providerEventId?: string;
  }): void {
    let pending = this.pendingMessageDeltas.get(params.execution.id);
    if (
      pending &&
      (pending.payload.type !== params.payload.type ||
        pending.payload.messageId !== params.payload.messageId)
    ) {
      this.dispatchPendingMessageDelta(params.execution.id);
      pending = undefined;
    }
    if (pending) {
      pending.payload = {
        ...pending.payload,
        text: pending.payload.text + params.payload.text,
      };
      return;
    }

    const timeout = setTimeout(() => {
      this.dispatchPendingMessageDelta(params.execution.id);
    }, STREAM_DELTA_FLUSH_INTERVAL_MS);
    this.pendingMessageDeltas.set(params.execution.id, {
      execution: params.execution,
      payload: params.payload,
      providerEventId: params.providerEventId,
      timeout,
    });
  }

  async flush(executionId: string): Promise<number | undefined> {
    this.dispatchPendingMessageDelta(executionId);
    const persistence = this.persistenceTails.get(executionId);
    if (!persistence) return undefined;
    const sequence = await persistence;
    if (this.persistenceTails.get(executionId) === persistence) {
      this.persistenceTails.delete(executionId);
      const timings = this.audioDeltaPersistenceTimings.get(executionId);
      if (timings) {
        // oxlint-disable-next-line no-console -- Structured, content-free production latency telemetry.
        console.info("[provider-runtime] audio_delta_persistence_latency", {
          executionId,
          batches: timings.batches,
          totalQueueWaitMs: Math.round(timings.queueWaitMs),
          totalPersistenceMs: Math.round(timings.persistenceMs),
        });
        this.audioDeltaPersistenceTimings.delete(executionId);
      }
    }
    return sequence;
  }

  duringRun<A, E>(
    executionId: string,
    work: Effect.Effect<A, E>,
  ): Effect.Effect<A, E> {
    const countPart = (change: 1 | -1) =>
      Effect.sync(() => {
        const parts = (this.publishingParts.get(executionId) ?? 0) + change;
        if (parts > 0) this.publishingParts.set(executionId, parts);
        else this.publishingParts.delete(executionId);
      });
    return Effect.acquireUseRelease(
      countPart(1),
      () => work,
      () =>
        Effect.andThen(
          countPart(-1),
          // A run does not wait for its last save here.
          Effect.forkIn(this.forgetWhenSaved(executionId), this.scope),
        ),
    );
  }

  /**
   * Removes what is only for the next event of a run. The unsaved events stay,
   * because a reader that connects later gets them from here.
   */
  private forgetWhenSaved(executionId: string): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      let lastSave: Promise<number> | undefined;
      do {
        lastSave = this.persistenceTails.get(executionId);
        // `trackPersistence` reports a failed save.
        yield* Effect.ignore(Effect.tryPromise(async () => lastSave));
        if (this.publishingParts.has(executionId)) return;
      } while (this.persistenceTails.get(executionId) !== lastSave);
      this.persistenceTails.delete(executionId);
      this.lastSequences.delete(executionId);
      this.persistenceFailures.delete(executionId);
      this.audioDeltaPersistenceTimings.delete(executionId);
    });
  }

  private dispatchPendingMessageDelta(executionId: string): void {
    const pending = this.pendingMessageDeltas.get(executionId);
    if (!pending) return;
    clearTimeout(pending.timeout);
    this.pendingMessageDeltas.delete(executionId);

    this.enqueueEvent(
      {
        execution: pending.execution,
        payload: pending.payload,
        providerEventId: pending.providerEventId,
      },
      true,
    );
  }

  private enqueueEvent(
    params: EventAppendInput,
    publishImmediately: boolean,
  ): { liveEvent: AiExecutionEvent; persisted: Promise<AiExecutionEvent> } {
    const executionId = params.execution.id;

    const sequence = (this.lastSequences.get(executionId) ?? 0) + 1;
    this.lastSequences.set(executionId, sequence);
    const liveEvent: AiExecutionEvent = {
      version: 1,
      id: randomUUID(),
      executionId,
      sequence,
      occurredAt: new Date().toISOString(),
      provider: params.execution.provider,
      ...params.payload,
    };
    if (publishImmediately) this.publishLive(liveEvent);

    const previous = this.persistenceTails.get(executionId);
    const queuedAt = performance.now();
    if (params.execution.request.taskKind === "voice_rewrite") {
      if (!this.audioDeltaPersistenceTimings.has(executionId)) {
        this.audioDeltaPersistenceTimings.set(executionId, {
          batches: 0,
          queueWaitMs: 0,
          persistenceMs: 0,
        });
      }
    }
    // The caller of a live event does not wait, so the save starts here.
    const persisted = runRuntimeEffect(
      this.saveEvent({
        event: params,
        liveEvent,
        previous,
        queuedAt,
        publishImmediately,
      }),
    );
    this.trackPersistence(
      executionId,
      persisted.then((event) => event.sequence),
    );
    return { liveEvent, persisted };
  }

  /** Saves an event after the earlier events of its execution. */
  private saveEvent(params: {
    event: EventAppendInput;
    liveEvent: AiExecutionEvent;
    previous: Promise<number> | undefined;
    queuedAt: number;
    publishImmediately: boolean;
  }): Effect.Effect<AiExecutionEvent, unknown> {
    const { event, liveEvent, previous } = params;
    const { executionId, sequence } = liveEvent;
    return Effect.gen({ self: this }, function* () {
      yield* Effect.tryPromise({
        try: async () => previous,
        catch: (error) => error,
      });
      const persistenceStartedAt = performance.now();
      const timings = this.audioDeltaPersistenceTimings.get(executionId);
      if (timings) {
        timings.batches += 1;
        timings.queueWaitMs += persistenceStartedAt - params.queuedAt;
      }
      const persisted = yield* this.persist(event);
      if (timings) {
        timings.persistenceMs += performance.now() - persistenceStartedAt;
      }
      if (persisted.sequence !== sequence) {
        return yield* Effect.fail(
          new Error(
            `AI runtime event sequence mismatch: expected ${sequence}, received ${persisted.sequence}`,
          ),
        );
      }
      const currentLiveEvents = this.liveEvents.get(executionId);
      currentLiveEvents?.delete(sequence);
      if (currentLiveEvents?.size === 0) {
        this.liveEvents.delete(executionId);
      }
      if (!params.publishImmediately) this.publish(persisted);
      return persisted;
    }).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          // The execution already has its failed status. Without this event,
          // its readers would wait for an end that never comes.
          if (event.payload.type === "error" && !params.publishImmediately) {
            this.publishLive(liveEvent);
          }
        }),
      ),
    );
  }

  private trackPersistence(
    executionId: string,
    persistence: Promise<number>,
  ): void {
    this.persistenceTails.set(executionId, persistence);
    void persistence.catch((error: unknown) => {
      if (this.persistenceFailures.has(executionId)) return;
      this.persistenceFailures.add(executionId);
      console.error("Provider event persistence failed", {
        executionId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  private persist(
    event: EventAppendInput,
  ): Effect.Effect<AiExecutionEvent, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { execution, payload, providerEventId } = event;
      if (payload.type === "approval_requested") {
        yield* this.storage.createApproval({
          execution,
          sessionGeneration: execution.request.expectedStateGeneration ?? 0,
          approval: payload.approval,
        });
      } else if (payload.type === "artifact_created") {
        yield* this.storage.createArtifact({
          execution,
          artifact: payload.artifact,
        });
      }
      return yield* this.storage.appendEvent({
        execution,
        payload,
        providerEventId,
      });
    });
  }

  /** Sends an event that the database does not have yet. */
  private publishLive(event: AiExecutionEvent): void {
    const unsaved =
      this.liveEvents.get(event.executionId) ??
      new Map<number, AiExecutionEvent>();
    unsaved.set(event.sequence, event);
    this.liveEvents.set(event.executionId, unsaved);
    this.publish(event);
  }

  private publish(event: AiExecutionEvent): void {
    for (const listener of Array.from(
      this.listeners.get(event.executionId) ?? [],
    )) {
      listener(event);
    }
  }

  listAfter(
    userId: string,
    executionId: string,
    sequence: number,
  ): Effect.Effect<AiExecutionEvent[], unknown> {
    return Effect.gen({ self: this }, function* () {
      // Taken before the read, because an event leaves the live events as
      // soon as the database has it.
      const unsaved = Array.from(
        this.liveEvents.get(executionId)?.values() ?? [],
      );
      const persisted = yield* this.storage.listEvents(
        userId,
        executionId,
        sequence,
      );
      const persistedSequences = new Set(
        persisted.map((event) => event.sequence),
      );
      const live = unsaved.filter(
        (event) =>
          event.sequence > sequence && !persistedSequences.has(event.sequence),
      );
      return [...persisted, ...live].sort(
        (left, right) => left.sequence - right.sequence,
      );
    });
  }

  subscribe(executionId: string, listener: EventListener): () => void {
    const listeners =
      this.listeners.get(executionId) ?? new Set<EventListener>();
    listeners.add(listener);
    this.listeners.set(executionId, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.listeners.delete(executionId);
    };
  }
}
