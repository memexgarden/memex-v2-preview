import { Effect, Stream } from "effect";
import type { AiExecution } from "../../core/types";
import { AiRuntimeCitationValidationError } from "../../core/utils/common-runtime-values";
import type { ExecutionAnswerStream } from "./execution-answer-stream";
import {
  buildCitationRepairPrompt,
  canonicalizeAnswer,
} from "./execution-citations";
import { ProviderToolExecutionError } from "./execution-failure";
import type { ExecutionLatencyRecorder } from "./execution-latency";
import {
  publishProviderEvents,
  type ProviderEventContext,
  type ProviderTurn,
} from "./provider-events";
import type { ProviderExecutionSourceRegistry } from "./source-registry";
import type { RuntimeOutputLine, RuntimeProcessHandle } from "../types";
import type { ProviderProtocolSession } from "../../provider-adapters/types";

/** A provider that works on an execution, and how to talk to it. */
export interface ActiveExecution {
  execution: AiExecution;
  protocol: ProviderProtocolSession;
  process: RuntimeProcessHandle;
}

function parseProviderFrame(line: string): unknown | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return { type: "runtime_log", message: trimmed };
  }
}

type TerminalStatus = NonNullable<
  ReturnType<ProviderProtocolSession["handleFrame"]>["terminalStatus"]
>;

/** Asks the provider to correct an answer with invalid citations, if it can. */
function requestCitationRepair(
  active: ActiveExecution,
  params: {
    answer: Pick<ExecutionAnswerStream, "rawText" | "reset">;
    sources: ProviderExecutionSourceRegistry;
  },
): boolean {
  const { execution, protocol } = active;
  const { answer, sources } = params;
  const { rawText } = answer;
  if (!rawText.trim()) return false;
  let rejection: InstanceType<typeof AiRuntimeCitationValidationError>;
  try {
    canonicalizeAnswer({
      rawText,
      request: execution.request,
      sources: sources.packets,
    });
    return false;
  } catch (error) {
    if (!(error instanceof AiRuntimeCitationValidationError)) throw error;
    rejection = error;
  }
  const repairCommand = protocol.prepareFollowUpTurn?.(
    buildCitationRepairPrompt(rejection.message, sources.packets.length),
  );
  if (!repairCommand) return false;
  console.warn("[provider-runtime] citation_repair_requested", {
    executionId: execution.id,
    reason: rejection.reason,
    message: rejection.message,
  });
  answer.reset();
  active.process.write(repairCommand);
  return true;
}

/**
 * Handles the provider's output until its turn ends or its process stops. The
 * status is missing when the process stopped without one.
 */
export function readProviderOutput(
  active: ActiveExecution,
  context: Omit<
    ProviderEventContext,
    "execution" | "classifiesMessagePhases"
  > & { signal: AbortSignal; isCancellationPending(): boolean },
): Effect.Effect<
  { terminalStatus?: TerminalStatus; citationRepairRequested: boolean },
  unknown
> {
  const { execution, protocol, process } = active;
  const { turn, signal } = context;
  // Request at most one citation repair turn if the provider supports it.
  // The final check can keep an answer with incomplete citation coverage.
  let citationRepairRequested = false;
  let terminalStatus: TerminalStatus | undefined;

  const handleFrame = (line: string) => {
    const frame = parseProviderFrame(line);
    if (frame === undefined) return [];
    context.latency.recordFirst("first_native_frame_observed");
    const normalized = protocol.handleFrame(frame);
    for (const outbound of normalized.outboundMessages ?? []) {
      process.write(outbound);
    }
    if (normalized.nativeSessionId) {
      turn.nativeSessionId = normalized.nativeSessionId;
    }
    if (normalized.terminalStatus) {
      terminalStatus = normalized.terminalStatus;
    }
    return normalized.events;
  };
  const startsRepairTurn = () =>
    terminalStatus === "completed" &&
    !citationRepairRequested &&
    !context.isCancellationPending() &&
    !turn.providerErrorMessage &&
    turn.unresolvedToolCalls.size === 0 &&
    requestCitationRepair(active, context);

  /** Whether the provider's turn continues after this line. */
  const handleOutput = (
    output: RuntimeOutputLine,
  ): Effect.Effect<boolean, unknown> =>
    Effect.gen(function* () {
      if (signal.aborted) return yield* Effect.fail(signal.reason);
      if (output.channel !== "stdout") {
        turn.stderrTail = `${turn.stderrTail}\n${output.line}`.slice(-4_000);
        return true;
      }
      const events = yield* Effect.try({
        try: () => handleFrame(output.line),
        catch: (error) => error,
      });
      yield* publishProviderEvents(events, {
        ...context,
        execution,
        classifiesMessagePhases: protocol.classifiesMessagePhases,
      });
      const repairs = yield* Effect.try({
        try: startsRepairTurn,
        catch: (error) => error,
      });
      if (repairs) {
        citationRepairRequested = true;
        terminalStatus = undefined;
      }
      if (terminalStatus) process.cancel();
      return !terminalStatus;
    });

  return Stream.fromAsyncIterable(process.output, (error) => error).pipe(
    Stream.runForEachWhile(handleOutput),
    Effect.map(() => ({ terminalStatus, citationRepairRequested })),
  );
}

/** Fails unless the provider completed its turn. */
export function assertProviderCompleted(params: {
  process: RuntimeProcessHandle;
  terminalStatus: TerminalStatus | undefined;
  turn: ProviderTurn;
  latency: Pick<ExecutionLatencyRecorder, "record">;
  startedAt: number;
  timeoutMs: number;
  signal: AbortSignal;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { turn, signal } = params;
    params.latency.record(
      "provider_output_finished",
      performance.now() - params.startedAt,
    );
    const exit = params.terminalStatus
      ? undefined
      : yield* Effect.tryPromise({
          try: () => params.process.wait(),
          catch: (error) => error,
        });
    if (signal.aborted) return yield* Effect.fail(signal.reason);
    if (exit?.timedOut) {
      return yield* Effect.fail(
        new Error(`Provider runtime timed out after ${params.timeoutMs} ms`),
      );
    }
    const terminalStatus =
      params.terminalStatus ?? (exit?.code === 0 ? "completed" : "failed");
    if (turn.unresolvedToolCalls.size > 0) {
      return yield* Effect.fail(
        new Error(
          `Provider runtime ended with unresolved tool calls: ${[
            ...turn.unresolvedToolCalls,
          ].join(", ")}`,
        ),
      );
    }
    if (turn.toolsUnreachable && terminalStatus !== "cancelled") {
      return yield* Effect.fail(
        new ProviderToolExecutionError("mcp_failed", turn.providerErrorMessage),
      );
    }
    if (terminalStatus !== "completed" || turn.providerErrorMessage) {
      return yield* Effect.fail(
        new Error(
          terminalStatus === "cancelled"
            ? "Execution cancelled"
            : turn.providerErrorMessage ||
                turn.stderrTail.trim() ||
                `Provider runtime exited with code ${String(exit?.code)}`,
        ),
      );
    }
  });
}
