import { Cause, Effect, Exit, Result, Scope } from "effect";
import type { AiExecution, AiExecutionSessionBinding } from "../../core/types";
import {
  addSyncRuntimeFinalizer,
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
  private readonly sessions = new Map<string, ExecutionScopeRecord>();
  private readonly running = new Set<Promise<void>>();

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
    runEffect: (admission: AdmittedExecution) => Effect.Effect<void, unknown>;
  }): ExecutionScopeRecord {
    const { execution, session, releaseCapacity } = params;
    const sessionScope = createRuntimeScope({ parent: this.coordinatorScope });
    const executionScope = createRuntimeScope({ parent: sessionScope });
    const authority = new AbortController();
    let record!: ExecutionScopeRecord;

    addSyncRuntimeFinalizer(executionScope, () => {
      releaseCapacity();
      if (this.executions.get(execution.id) === record) {
        this.executions.delete(execution.id);
      }
    });
    addSyncRuntimeFinalizer(sessionScope, () => {
      if (this.sessions.get(session.id) === record) {
        this.sessions.delete(session.id);
      }
    });

    const admission: AdmittedExecution = { execution, session, authority };
    const work = params.runEffect(admission).pipe(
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
    };
    this.executions.set(execution.id, record);
    this.sessions.set(session.id, record);
    this.running.add(done);
    void done.finally(() => {
      this.running.delete(done);
    });
    return record;
  }

  awaitAllRunning(): Effect.Effect<void> {
    return Effect.promise(() => Promise.allSettled(this.running)).pipe(
      Effect.asVoid,
    );
  }

  close(): Effect.Effect<void> {
    return Scope.close(this.coordinatorScope, Exit.void);
  }
}
