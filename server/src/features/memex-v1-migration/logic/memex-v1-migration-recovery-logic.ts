import { Logic } from "@app/common/features/core/logic/logic";
import { Effect } from "effect";
import type { BackendLogicProps } from "../../core/logic/types";
import type { MemexV1MigrationProgressStorage } from "../storage/memex-v1-migration-progress-storage";

// A run that nothing worked on for a week must not start again by surprise.
const RECOVERY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

interface MemexV1MigrationRecoveryLogicProps extends BackendLogicProps<
  never,
  "logger"
> {
  runs: Pick<
    MemexV1MigrationProgressStorage,
    "listUnfinishedRuns" | "failUnchangedRun"
  >;
}

/** Decides at service start what happens to the runs that a stop interrupted. */
export class MemexV1MigrationRecoveryLogic extends Logic<
  MemexV1MigrationRecoveryLogicProps,
  Record<string, never>
> {
  constructor(deps: MemexV1MigrationRecoveryLogicProps) {
    super({ deps, initialState: {} });
  }

  /** Returns the runs to resume, and ends the older ones as failed. */
  findRunsToResume(): Effect.Effect<string[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const cutoff = Date.now() - RECOVERY_WINDOW_MS;
      const runIds: string[] = [];
      for (const run of yield* this.deps.runs.listUnfinishedRuns()) {
        if (Date.parse(run.updated_at) >= cutoff) {
          runIds.push(run.id);
          continue;
        }
        yield* this.deps.runs.failUnchangedRun(run, {
          code: "V1_MIGRATION_INTERRUPTED",
          message:
            "This migration stopped before it finished. Start it again to continue from where it stopped.",
        });
        this.deps.services.logger.warn(
          "[user-data-migration-worker] ended an old unfinished run",
          { runId: run.id, updatedAt: run.updated_at },
        );
      }
      return runIds;
    });
  }
}
