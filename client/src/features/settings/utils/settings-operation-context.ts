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

export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
