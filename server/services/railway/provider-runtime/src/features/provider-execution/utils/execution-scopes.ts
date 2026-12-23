import { Cause, Effect, Exit, Result, Scope } from "effect";
import type { AiExecution, AiExecutionSessionBinding } from "../../core/types";
import {
  addSyncRuntimeFinalizer,
  closeRuntimeScope,
  createRuntimeScope,
  forkInRuntimeScope,
  isRuntimeScopeClosed,
} from "../../core/utils/runtime-scope";

export interface AdmittedExecution {
  execution: AiExecution;
  session: AiExecutionSessionBinding;
  authority: AbortController;
}

export interface ExecutionScopeRecord extends AdmittedExecution {
  readonly scope: Scope.Closeable;
  readonly sessionScope: Scope.Closeable;
  readonly run: Promise<void>;
  stopDispatched: boolean;
  clearStopTimer?: () => void;
}

interface SessionScopeEntry {
  readonly scope: Scope.Closeable;
  readonly run: Promise<void>;
  readonly ready: Promise<void>;
  readonly markReady: () => void;
}

function failureMessage(cause: Cause.Cause<unknown>): string {
  const expected = Cause.findError(cause);
  if (Result.isSuccess(expected)) {
    return expected.success instanceof Error
      ? expected.success.message
      : String(expected.success);
  }
  const defect = Cause.findDefect(cause);
  if (Result.isSuccess(defect)) {
    return defect.success instanceof Error
      ? defect.success.message
      : String(defect.success);
  }
  const squashed = Cause.squash(cause);
  return squashed instanceof Error ? squashed.message : String(squashed);
}

/**
 * Owns separated coordinator, session, and execution Effect scopes so accepted
 * execution work outlives HTTP requests and subscriber streams.
 */
export class ExecutionScopeRegistry {
  readonly coordinatorScope: Scope.Closeable;
  private readonly executions = new Map<string, ExecutionScopeRecord>();
  private readonly sessions = new Map<string, SessionScopeEntry>();
  private readonly running = new Set<Promise<void>>();
  private readonly fallbackStopDispatched = new Set<string>();
  private readonly fallbackStopTimers = new Map<string, () => void>();

  constructor(processScope?: Scope.Scope) {
    this.coordinatorScope = createRuntimeScope({ parent: processScope });
  }

  isClosed(): boolean {
    return isRuntimeScopeClosed(this.coordinatorScope);
  }

  hasActiveWork(): boolean {
    return (
      this.running.size > 0 ||
      this.executions.size > 0 ||
      this.sessions.size > 0
    );
  }

  admittedCount(): number {
    return this.executions.size;
  }

  admittedValues(): ExecutionScopeRecord[] {
    return Array.from(this.executions.values());
  }

  getExecution(executionId: string): ExecutionScopeRecord | undefined {
    return this.executions.get(executionId);
  }

  getSessionRun(sessionId: string): Promise<void> | undefined {
    return this.sessions.get(sessionId)?.run;
  }

  admit(params: {
    execution: AiExecution;
    session: AiExecutionSessionBinding;
    releaseCapacity: () => void;
    runEffect: (context: {
      admission: AdmittedExecution;
      markSessionReady: () => void;
    }) => Effect.Effect<void, unknown>;
  }): ExecutionScopeRecord {
    const { execution, session, releaseCapacity } = params;
    const sessionScope = createRuntimeScope({ parent: this.coordinatorScope });
    const executionScope = createRuntimeScope({ parent: sessionScope });
    let markReady: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      markReady = resolve;
    });
    const authority = new AbortController();
    let record!: ExecutionScopeRecord;
    let sessionEntry!: SessionScopeEntry;

    addSyncRuntimeFinalizer(executionScope, () => {
      record.clearStopTimer?.();
      record.clearStopTimer = undefined;
      releaseCapacity();
      if (this.executions.get(execution.id) === record) {
        this.executions.delete(execution.id);
      }
    });
    addSyncRuntimeFinalizer(sessionScope, () => {
      markReady();
      if (this.sessions.get(session.id) === sessionEntry) {
        this.sessions.delete(session.id);
      }
    });

    const admission: AdmittedExecution = { execution, session, authority };
    const work = params
      .runEffect({ admission, markSessionReady: markReady })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (Cause.hasInterruptsOnly(cause)) return;
            console.error("Provider execution lifecycle failed", {
              executionId: execution.id,
              userId: execution.userId,
              error: failureMessage(cause),
            });
          }),
        ),
        Effect.ensuring(
          Effect.gen(function* () {
            yield* Scope.close(executionScope, Exit.void);
            yield* Scope.close(sessionScope, Exit.void);
          }),
        ),
      );

    // Fork into coordinatorScope so closing executionScope inside ensuring
    // does not interrupt its own finalization, while staying detached from HTTP.
    const { done } = forkInRuntimeScope(this.coordinatorScope, work);
    record = {
      execution,
      session,
      authority,
      scope: executionScope,
      sessionScope,
      run: done,
      stopDispatched: false,
    };
    sessionEntry = {
      scope: sessionScope,
      run: done,
      ready,
      markReady,
    };
    this.executions.set(execution.id, record);
    this.sessions.set(session.id, sessionEntry);
    this.running.add(done);
    void done.finally(() => {
      this.running.delete(done);
    });
    return record;
  }

  /**
   * Ensures an explicit authorized Stop targets an execution at most once per
   * active provider attempt and registers any grace-period timer for cleanup.
   */
  dispatchStopOnce(
    executionId: string,
    dispatch: () => (() => void) | undefined,
  ): boolean {
    const record = this.executions.get(executionId);
    if (record) {
      if (record.stopDispatched) return false;
      record.stopDispatched = true;
      record.clearStopTimer = dispatch();
      return true;
    }
    if (this.fallbackStopDispatched.has(executionId)) return false;
    this.fallbackStopDispatched.add(executionId);
    const clearTimer = dispatch();
    if (clearTimer) this.fallbackStopTimers.set(executionId, clearTimer);
    return true;
  }

  resetAttemptStop(executionId: string, clearDispatched: boolean): void {
    const record = this.executions.get(executionId);
    if (record) {
      record.clearStopTimer?.();
      record.clearStopTimer = undefined;
      if (clearDispatched) record.stopDispatched = false;
      return;
    }
    this.fallbackStopTimers.get(executionId)?.();
    this.fallbackStopTimers.delete(executionId);
    if (clearDispatched) this.fallbackStopDispatched.delete(executionId);
  }

  async awaitAllRunning(): Promise<void> {
    await Promise.allSettled(this.running);
  }

  close(): Promise<void> {
    return closeRuntimeScope(this.coordinatorScope);
  }
}
