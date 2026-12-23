import type { TaskName } from "@app/common/features/core/logic/logic";
import type { GetStartedPageLogicState } from "./get-started-types";

type OnboardingTaskName = TaskName<GetStartedPageLogicState>;

/** Runs the tasks of one name one after the other, and gives the caller their result or error. */
export class OnboardingTaskQueue {
  private readonly pendingTasks = new Map<OnboardingTaskName, Promise<void>>();

  constructor(
    private readonly deps: {
      /** Read at the start of each task, because a restarted Logic has a new signal. */
      isStopped: () => boolean;
      executeTask: (
        name: OnboardingTaskName,
        task: () => Promise<void>,
      ) => Promise<unknown>;
    },
  ) {}

  run<Result>(
    name: OnboardingTaskName,
    task: () => Promise<Result>,
  ): Promise<Result> {
    const run = async (): Promise<Result> => {
      if (this.deps.isStopped()) return task();
      let result!: Result;
      let failure: { error: unknown } | undefined;
      await this.deps.executeTask(name, async () => {
        try {
          result = await task();
        } catch (error) {
          failure = { error };
          throw error;
        }
      });
      if (failure) throw failure.error;
      return result;
    };
    const previous = this.pendingTasks.get(name);
    const current = previous ? previous.then(run) : run();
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
}
