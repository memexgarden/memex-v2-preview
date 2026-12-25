import { Effect } from "effect";
import type { TaskName } from "@app/common/features/core/logic/logic";
import type { UserSettings } from "@app/common/features/users/types";
import type { SettingsLogicState } from "../ui/logic-state";
import type { SettingsLogicDeps, SettingsLogicProps } from "../ui/logic-types";

export interface PendingSettingConfigMutation {
  settingId: string;
  config: Partial<Record<string, unknown>>;
  previousValues: Record<string, unknown>;
}

/** One restore of an App Store purchase, for the account that asked for it. */
export interface PurchaseRestore {
  userId: string | undefined;
  hasReportedFailure: boolean;
}

/**
 * Per-Logic mutable values that are not render state: the saved message
 * timer, the profile edit load counter, the account of the shown settings,
 * the pending setting changes, the highlight colors before an unsaved choice
 * and the newest purchase restore, which is the only one that the page shows.
 * `SettingsLogic` owns one instance and gives it to the operation functions.
 */
export interface SettingsRuntime {
  savedMessageTimeout: ReturnType<typeof setTimeout> | null;
  profileEditLoadRequestId: number;
  settingsUserId: string | undefined;
  pendingSettingConfigMutations: PendingSettingConfigMutation[];
  colorsBeforeChoice:
    UserSettings["highlightColors"]["config"]["colors"] | null;
  purchaseRestore: PurchaseRestore | null;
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

/** The page shows `message` for a failure. Its cause keeps the details. */
export function explainFailure(
  message: string,
): <Output>(
  action: Effect.Effect<Output, unknown>,
) => Effect.Effect<Output, Error> {
  return Effect.mapError((cause) => new Error(message, { cause }));
}

/** The row of the linked account shows the error; `null` removes it. */
export function showConnectionError(
  ctx: Pick<SettingsOperationContext, "getState" | "setState">,
  connectionId: string,
  error: string | null,
): void {
  const { [connectionId]: _previous, ...others } =
    ctx.getState().aiConnectionErrors;
  ctx.setState({
    aiConnectionErrors:
      error === null ? others : { ...others, [connectionId]: error },
  });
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
    settingsUserId: undefined,
    pendingSettingConfigMutations: [],
    colorsBeforeChoice: null,
    purchaseRestore: null,
  };
}
