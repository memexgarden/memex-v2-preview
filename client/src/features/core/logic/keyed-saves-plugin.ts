import type { Effect } from "effect";
import {
  readFieldErrors,
  type TaskFieldErrors,
} from "@app/common/features/core/logic/logic";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import {
  runTask,
  TaskExitError,
} from "@app/common/features/core/logic/logic-task";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";

interface SaveDeps {
  services?: { logger: LoggerServiceInterface };
}

interface KeyedSavesState {
  /** How many saves of each key run or wait. A key with none has no entry. */
  pendingByKey: Readonly<Record<string, number>>;
  /** The message of the last failed save of each key. */
  errorsByKey: Readonly<Record<string, string>>;
  /** The messages of single fields that the backend refused, by key. */
  fieldErrorsByKey: Readonly<Record<string, TaskFieldErrors>>;
}

const EMPTY: KeyedSavesState = {
  pendingByKey: {},
  errorsByKey: {},
  fieldErrorsByKey: {},
};

export const PAGE_SAVE_SKIPPED =
  "An earlier change did not save, so this action did not run. Look at the error of that change.";

/**
 * The saves of the items of a list, keyed by the item's ID. A save of one
 * item runs at once, also while the saves of other items run, so no control
 * waits for another item. The saves of one key go to the server in the order
 * of the calls, so an approval after an edit approves the edited values. When
 * a save fails, the saves of its key that wait for it do not run, because the
 * person chose them after the failed one.
 *
 * `executeTask` does not fit a list: it ignores a second call while the first
 * runs, and its one state makes each control of the page wait.
 */
export class KeyedSavesPlugin extends LogicPlugin<SaveDeps, KeyedSavesState> {
  // `setState` does nothing while the owner is closed, but a save can end
  // then. This copy keeps the result, and `onInitialize` shows it again, so
  // a restart has no key that stays pending.
  private saved = EMPTY;
  private readonly lastByKey = new Map<string, Promise<boolean>>();
  private page: Promise<unknown> | null = null;

  constructor(deps: SaveDeps = {}) {
    super({ deps, initialState: EMPTY });
  }

  protected override async onInitialize(): Promise<void> {
    this.setState(this.saved);
  }

  /**
   * Resolves `true` after a success. A failure keeps its message under the
   * key and resolves `false`, as does a save that did not run. It never
   * rejects.
   */
  save<E = unknown>(
    key: string,
    work: () => Promise<void> | Effect.Effect<void, E>,
  ): Promise<boolean> {
    const waitsFor = this.lastByKey.get(key);
    const page = this.page;
    const { [key]: previousError, ...errorsByKey } = this.saved.errorsByKey;
    const { [key]: previousFields, ...fieldErrorsByKey } =
      this.saved.fieldErrorsByKey;
    this.write({ errorsByKey, fieldErrorsByKey });
    this.count(key, 1);
    // With nothing to wait for, `work` starts in this call, so that its
    // change shows in the same frame as the click.
    const done = (async () => {
      if (waitsFor && !(await waitsFor)) {
        return false;
      }
      if (page) {
        await page;
      }
      const outcome = await runTask({
        task: work,
        deps: this.deps,
        name: "save",
      });
      if (outcome.kind === "success") {
        return true;
      }
      const message =
        outcome.kind === "interrupted" ? previousError : outcome.message;
      const fields =
        outcome.kind === "interrupted"
          ? previousFields
          : outcome.kind === "error"
            ? readFieldErrors(outcome.error)
            : null;
      this.write({
        ...(message !== undefined && {
          errorsByKey: { ...this.saved.errorsByKey, [key]: message },
        }),
        ...(fields && {
          fieldErrorsByKey: { ...this.saved.fieldErrorsByKey, [key]: fields },
        }),
      });
      return false;
    })().finally(() => this.count(key, -1));
    this.lastByKey.set(key, done);
    return done;
  }

  /**
   * A save of the whole page, such as Approve All. Run it inside
   * `executeTask`. It waits for each item save that runs or waits, and for
   * the page save before it. The item saves that come later wait for it.
   * When an item save that it waits for fails, `work` does not run, because
   * the person chose it after that save: Approve All must not approve the
   * values from before a failed edit. A failure rejects, so that the task of
   * the caller keeps the error.
   */
  async savePage<E = unknown>(
    work: () => Promise<void> | Effect.Effect<void, E>,
  ): Promise<void> {
    const run = Promise.all([this.page, ...this.lastByKey.values()]).then(
      async (saved) => {
        if (saved.includes(false)) {
          throw new Error(PAGE_SAVE_SKIPPED);
        }
        const outcome = await runTask({
          task: work,
          deps: this.deps,
          name: "savePage",
        });
        if (outcome.kind === "error") {
          throw outcome.error;
        }
        if (outcome.kind !== "success") {
          throw new TaskExitError(outcome);
        }
      },
    );
    const page = run.catch(() => undefined);
    this.page = page;
    try {
      await run;
    } finally {
      if (this.page === page) {
        this.page = null;
      }
    }
  }

  private count(key: string, step: number): void {
    const { [key]: count = 0, ...others } = this.saved.pendingByKey;
    const next = count + step;
    if (next === 0) {
      this.lastByKey.delete(key);
    }
    this.write({
      pendingByKey: next > 0 ? { ...others, [key]: next } : others,
    });
  }

  private write(updates: Partial<KeyedSavesState>): void {
    this.saved = { ...this.saved, ...updates };
    this.setState(updates);
  }
}
