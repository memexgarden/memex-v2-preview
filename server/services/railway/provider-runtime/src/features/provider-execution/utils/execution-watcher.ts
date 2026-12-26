import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import {
  forkInRuntimeScope,
  sleepUnrefEffect,
} from "../../core/utils/runtime-scope";
import type { AiRuntimeStorageInterface } from "../../provider-state/types";
import { ConnectionRevokedError } from "./execution-failure";
import type {
  AdmittedExecution,
  ExecutionScopeRegistry,
} from "./execution-scopes";

const MAX_FAILED_CHECKS = 5;

/**
 * Asks the database each second what another replica changed for the runs of
 * this process: a disconnected provider, or a Stop. The CLI of a run can be
 * silent, so its output cannot start this check. At most one check is in
 * flight, and only while runs are admitted.
 */
export class ExecutionWatcher {
  private active = false;
  private failedChecks = 0;

  constructor(
    private readonly deps: {
      storage: Pick<
        AiRuntimeStorageInterface,
        "getAuthorizedConnectionOwners" | "listCancelledExecutions"
      >;
      scopes: ExecutionScopeRegistry;
      stop: (executionId: string) => void;
    },
  ) {}

  start(): void {
    const { scopes } = this.deps;
    if (this.active || scopes.isClosed()) return;
    if (!scopes.admittedCount()) {
      this.failedChecks = 0;
      return;
    }
    this.active = true;
    const loop = Effect.gen({ self: this }, function* () {
      while (scopes.admittedCount() > 0 && !scopes.isClosed()) {
        yield* sleepUnrefEffect(1_000);
        const admitted = scopes.admittedValues();
        if (!admitted.length) break;
        const result = yield* Effect.result(
          Effect.andThen(
            this.verifyConnections(admitted),
            this.findStops(admitted),
          ),
        );
        if (result._tag === "Success") {
          this.failedChecks = 0;
          continue;
        }
        // One slow database response must not end every running task.
        this.failedChecks += 1;
        if (this.failedChecks >= MAX_FAILED_CHECKS) {
          for (const { authority } of admitted) authority.abort(result.failure);
        }
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          this.active = false;
          this.start();
        }),
      ),
    );
    forkInRuntimeScope(scopes.coordinatorScope, loop);
  }

  /** Ends the runs whose user disconnected the provider. */
  verifyConnections(
    admitted: AdmittedExecution[],
  ): Effect.Effect<void, unknown> {
    const ids = [
      ...new Set(admitted.map(({ execution }) => execution.connectionId)),
    ];
    if (!ids.length) return Effect.void;
    return this.deps.storage.getAuthorizedConnectionOwners(ids).pipe(
      Effect.mapError((error) => {
        console.error("Provider connection authorization check failed", {
          connectionCount: ids.length,
          errorType: error instanceof Error ? error.name : typeof error,
        });
        return new Error("Could not verify provider connection");
      }),
      Effect.map((owners) => {
        for (const { execution, authority } of admitted) {
          if (owners.get(execution.connectionId) !== execution.userId) {
            authority.abort(new ConnectionRevokedError());
          }
        }
      }),
    );
  }

  /** Stops the runs that another replica saved as cancelled. */
  findStops(admitted: AdmittedExecution[]): Effect.Effect<void, unknown> {
    return this.deps.storage
      .listCancelledExecutions(admitted.map(({ execution }) => execution.id))
      .pipe(
        Effect.flatMap(
          Effect.forEach(
            // A provider that has just ended does not accept the Stop.
            (id) => Effect.ignore(attempt(() => this.deps.stop(id))),
            { discard: true },
          ),
        ),
      );
  }
}
