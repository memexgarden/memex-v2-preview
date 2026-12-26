import { Effect } from "effect";
import type { AiExecution, AiExecutionEventPayload } from "../../core/types";
import { attempt } from "../../core/utils/attempt";
import type { AppendOnlyEventPublisher } from "../../provider-state/types";

export type ExecutionEventSink = Pick<
  AppendOnlyEventPublisher,
  "append" | "appendLive" | "bufferMessageDelta" | "duringRun" | "flush"
>;

/**
 * Publishes the events of one attempt, and knows the sequence of the last one
 * for the checkpoint.
 */
export class ExecutionEventWriter {
  private sequence = 0;

  constructor(
    private readonly sink: ExecutionEventSink,
    private readonly execution: AiExecution,
  ) {}

  get lastSequence(): number {
    return this.sequence;
  }

  /** Ends when the event is saved. */
  append(
    payload: AiExecutionEventPayload,
    providerEventId?: string,
  ): Effect.Effect<void, unknown> {
    return attempt(() =>
      this.sink.append({
        execution: this.execution,
        payload,
        providerEventId,
      }),
    ).pipe(
      Effect.map(({ sequence }) => {
        this.sequence = sequence;
      }),
    );
  }

  /** Delivers the event now and saves it later. */
  appendLive(payload: AiExecutionEventPayload): void {
    this.sequence = this.sink.appendLive({
      execution: this.execution,
      payload,
    }).sequence;
  }

  bufferMessageDelta(
    payload: Parameters<ExecutionEventSink["bufferMessageDelta"]>[0]["payload"],
  ): void {
    this.sink.bufferMessageDelta({ execution: this.execution, payload });
  }

  /** Resolves when all earlier events are saved. */
  async flush(): Promise<void> {
    this.sequence = (await this.sink.flush(this.execution.id)) ?? this.sequence;
  }
}
