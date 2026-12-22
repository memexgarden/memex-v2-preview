import type { AiExecution } from "../../core/types";
import { AiRuntimeCitationValidationError } from "../../core/utils/common-runtime-values";
import type { ExecutionAnswerStream } from "./execution-answer-stream";
import {
  buildCitationRepairPrompt,
  canonicalizeAnswer,
} from "./execution-citations";
import type { ExecutionLatencyRecorder } from "./execution-latency";
import {
  publishProviderEvents,
  type ProviderEventContext,
  type ProviderTurn,
} from "./provider-events";
import type { ProviderExecutionSourceRegistry } from "./source-registry";
import type { RuntimeProcessHandle } from "../types";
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
export async function readProviderOutput(
  active: ActiveExecution,
  context: Omit<
    ProviderEventContext,
    "execution" | "classifiesMessagePhases"
  > & { signal: AbortSignal },
): Promise<{
  terminalStatus?: TerminalStatus;
  citationRepairRequested: boolean;
}> {
  const { execution, protocol, process } = active;
  const { turn, signal } = context;
  // Request at most one citation repair turn if the provider supports it.
  // The final check can keep an answer with incomplete citation coverage.
  let citationRepairRequested = false;
  let terminalStatus: TerminalStatus | undefined;
  for await (const output of process.output) {
    signal.throwIfAborted();
    if (output.channel !== "stdout") {
      turn.stderrTail = `${turn.stderrTail}\n${output.line}`.slice(-4_000);
      continue;
    }
    const frame = parseProviderFrame(output.line);
    if (frame === undefined) continue;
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
    await publishProviderEvents(normalized.events, {
      ...context,
      execution,
      classifiesMessagePhases: protocol.classifiesMessagePhases,
    });
    if (
      terminalStatus === "completed" &&
      !citationRepairRequested &&
      !turn.providerErrorMessage &&
      turn.unresolvedToolCalls.size === 0 &&
      requestCitationRepair(active, context)
    ) {
      citationRepairRequested = true;
      terminalStatus = undefined;
      continue;
    }
    if (terminalStatus) {
      process.cancel();
      break;
    }
  }
  return { terminalStatus, citationRepairRequested };
}

/** Throws unless the provider completed its turn. */
export async function assertProviderCompleted(params: {
  process: RuntimeProcessHandle;
  terminalStatus: TerminalStatus | undefined;
  turn: ProviderTurn;
  latency: Pick<ExecutionLatencyRecorder, "record">;
  startedAt: number;
  timeoutMs: number;
  signal: AbortSignal;
}): Promise<void> {
  const { turn, signal } = params;
  let { terminalStatus } = params;
  params.latency.record(
    "provider_output_finished",
    performance.now() - params.startedAt,
  );
  const exit = terminalStatus ? undefined : await params.process.wait();
  signal.throwIfAborted();
  if (exit?.timedOut) {
    throw new Error(`Provider runtime timed out after ${params.timeoutMs} ms`);
  }
  if (!terminalStatus) {
    terminalStatus = exit?.code === 0 ? "completed" : "failed";
  }
  if (turn.unresolvedToolCalls.size > 0) {
    throw new Error(
      `Provider runtime ended with unresolved tool calls: ${[
        ...turn.unresolvedToolCalls,
      ].join(", ")}`,
    );
  }
  if (terminalStatus !== "completed" || turn.providerErrorMessage) {
    throw new Error(
      terminalStatus === "cancelled"
        ? "Execution cancelled"
        : turn.providerErrorMessage ||
            turn.stderrTail.trim() ||
            `Provider runtime exited with code ${String(exit?.code)}`,
    );
  }
}
