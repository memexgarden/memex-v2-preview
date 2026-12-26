import { Effect, Exit } from "effect";
import type { TaskName } from "@app/common/features/core/logic/logic";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { GetStartedPageLogicState } from "./get-started-types";

type OnboardingTaskName = TaskName<GetStartedPageLogicState>;

/**
 * Runs the tasks of one name one after the other, and gives the caller their
 * result or error. A task finishes, also when its page closes.
 */
export class OnboardingTaskQueue {
  private readonly pendingTasks = new Map<OnboardingTaskName, Promise<void>>();

  constructor(
    private readonly deps: {
      /** Read at the start of each task, because a restarted Logic has a new signal. */
      isStopped: () => boolean;
      executeTask: (
        name: OnboardingTaskName,
        task: () => Effect.Effect<void, unknown>,
      ) => Promise<unknown>;
    },
  ) {}

  run<Result>(
    name: OnboardingTaskName,
    task: () => Effect.Effect<Result, unknown>,
  ): Promise<Result> {
    const previous = this.pendingTasks.get(name);
    const current = runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        if (previous) yield* Effect.promise(() => previous);
        return yield* this.deps.isStopped()
          ? task()
          : this.executeTask(name, task);
      }),
    );
    const settled = current.then(
      () => undefined,
      () => undefined,
    );
    this.pendingTasks.set(name, settled);
    void settled.then(() => {
      if (this.pendingTasks.get(name) === settled) {
        this.pendingTasks.delete(name);
      }
    });
    return current;
  }

  private executeTask<Result>(
    name: OnboardingTaskName,
    task: () => Effect.Effect<Result, unknown>,
  ): Effect.Effect<Result, unknown> {
    return Effect.gen({ self: this }, function* () {
      let exit: Exit.Exit<Result, unknown> = Exit.interrupt();
      yield* Effect.promise(() =>
        this.deps.executeTask(name, () =>
          Effect.suspend(task).pipe(
            Effect.onExit((taskExit) =>
              Effect.sync(() => {
                exit = taskExit;
              }),
            ),
            Effect.asVoid,
            Effect.uninterruptible,
          ),
        ),
      );
      return yield* exit;
    });
  }
}
