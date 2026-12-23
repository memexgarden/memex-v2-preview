import type { AiExecution } from "../../core/types";

/** Logs how long the phases of one chat or voice attempt take. */
export class ExecutionLatencyRecorder {
  private readonly startedAt = performance.now();
  private readonly observed = new Set<string>();

  constructor(private readonly execution: AiExecution) {}

  record(phase: string, durationMs?: number): void {
    const { execution } = this;
    if (
      execution.request.taskKind !== "voice_rewrite" &&
      execution.request.taskKind !== "chat"
    )
      return;
    // oxlint-disable-next-line no-console -- Structured, content-free production latency telemetry.
    console.info(
      execution.request.taskKind === "chat"
        ? "[provider-runtime] chat_execution_latency"
        : "[provider-runtime] audio_execution_latency",
      {
        executionId: execution.id,
        provider: execution.provider,
        phase,
        elapsedMs: Math.round(performance.now() - this.startedAt),
        ...(durationMs == null ? {} : { durationMs: Math.round(durationMs) }),
      },
    );
  }

  /** Records a phase only the first time that the attempt reaches it. */
  recordFirst(phase: string): void {
    if (this.observed.has(phase)) return;
    this.observed.add(phase);
    this.record(phase);
  }
}
