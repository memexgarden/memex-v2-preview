import { Effect } from "effect";
import type { TaskName } from "@app/common/features/core/logic/logic";
import type { SettingsLogicState } from "../ui/logic-state";
import type { SettingsLogicDeps, SettingsLogicProps } from "../ui/logic-types";

export interface PendingSettingConfigMutation {
  settingId: string;
  config: Partial<Record<string, unknown>>;
  previousValues: Record<string, unknown>;
}

/**
 * Per-Logic mutable values that are not render state: the saved message
 * timer, the profile edit load counter and the pending setting changes.
 * `SettingsLogic` owns one instance and gives it to the operation functions.
 */
export interface SettingsRuntime {
  savedMessageTimeout: ReturnType<typeof setTimeout> | null;
  profileEditLoadRequestId: number;
  pendingSettingConfigMutations: PendingSettingConfigMutation[];
}

/**
 * What the operation functions of the settings receive from
 * `SettingsLogic`: its services, its state access and its task queue. The
 * Logic keeps the state and the lifetime. The operations read and write
 * through these members only.
 */
export interface SettingsOperationContext {
  readonly deps: SettingsLogicDeps;
  readonly runtime: SettingsRuntime;
  getSignal: () => AbortSignal;
  getState: () => SettingsLogicState;
  setState: (updates: Partial<SettingsLogicState>) => void;
  getInputs: () => SettingsLogicProps;
  runSettingsTask: <Result>(
    name: TaskName<SettingsLogicState>,
    task: () => Promise<Result>,
  ) => Promise<Result>;
  runSettingsEffect: (
    name: TaskName<SettingsLogicState>,
    task: () => Effect.Effect<void, unknown>,
  ) => Promise<void>;
  runSettingsWrite: (
    name: TaskName<SettingsLogicState>,
    write: () => Effect.Effect<void, unknown>,
  ) => Promise<void>;
  executeTask: (
    name: TaskName<SettingsLogicState>,
    task: () => Promise<void> | Effect.Effect<void, unknown>,
  ) => Promise<void>;
}

export function request<Output>(
  run: () => Promise<Output>,
): Effect.Effect<Output, unknown> {
  return Effect.tryPromise({ try: run, catch: (error) => error });
}

/**
 * Shows the result of `work`, but only while the account that started it is
 * signed in. A failure for an earlier account is reported and not shown.
 */
export function showToSameAccount<Output>(
  { deps }: Pick<SettingsOperationContext, "deps">,
  work: Effect.Effect<Output, unknown>,
  show: (output: Output) => void,
): Effect.Effect<void, unknown> {
  const { globalLogic, bgModules } = deps;
  return Effect.suspend(() => {
    const userId = globalLogic.state.user?.id;
    const isSameAccount = () => globalLogic.state.user?.id === userId;
    return work.pipe(
      Effect.flatMap((output) =>
        Effect.try({
          try: () => {
            if (isSameAccount()) show(output);
          },
          catch: (error) => error,
        }),
      ),
      Effect.catch((error) =>
        isSameAccount()
          ? Effect.fail(error)
          : Effect.sync(() =>
              reportEarlierAccountFailure(bgModules.errorHandling, error),
            ),
      ),
    );
  });
}

export function reportEarlierAccountFailure(
  errorHandling: SettingsOperationContext["deps"]["bgModules"]["errorHandling"],
  error: unknown,
): void {
  errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: {
      context: "settings-earlier-account-failed",
      errorClass: "yellow",
    },
  });
}

export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Reports the failure of an action. Only the account that started the action
 * also gets the failure on the page.
 */
export function reportActionFailure<Output>(
  { deps }: Pick<SettingsOperationContext, "deps">,
  options: { context: string; userId: string | undefined },
): (
  action: Effect.Effect<Output, unknown>,
) => Effect.Effect<Output | void, unknown> {
  const { globalLogic, bgModules } = deps;
  return Effect.catch((error) =>
    Effect.suspend(() => {
      bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: { context: options.context, errorClass: "yellow" },
      });
      return globalLogic.state.user?.id === options.userId
        ? Effect.fail(error)
        : Effect.void;
    }),
  );
}

/** Fixes the context of an operation function, so that the Logic exposes it as a method. */
export function bindOp<Args extends unknown[], Result>(
  ctx: SettingsOperationContext,
  operation: (ctx: SettingsOperationContext, ...args: Args) => Result,
): (...args: Args) => Result {
  return (...args) => operation(ctx, ...args);
}

export function createSettingsRuntime(): SettingsRuntime {
  return {
    savedMessageTimeout: null,
    profileEditLoadRequestId: 0,
    pendingSettingConfigMutations: [],
  };
}
