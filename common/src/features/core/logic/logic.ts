import type { Effect } from "effect";
import { createSelect } from "./logic-selection.js";
import { runTask } from "./logic-task.js";
import {
  EventEmitter,
  type EventListener,
  type Unsubscribe,
} from "../events/event-emitter.js";

export interface LogicPluginLifecycle {
  initialize(): Promise<void>;
  cleanup(): Promise<void>;
  /** A Logic gives its active state to each plugin. */
  receiveActive?(active: boolean): void;
}

export type LogicPluginFactories<
  Deps,
  Plugins extends Record<string, LogicPluginLifecycle>,
> = {
  [Key in keyof Plugins]: (deps: Deps) => Plugins[Key];
};

export interface LogicOptions<
  Deps,
  State extends object,
  Plugins extends Record<string, LogicPluginLifecycle> = Record<string, never>,
> {
  deps: Deps;
  initialState: State;
  /** Each factory must return a new plugin instance for this Logic instance. */
  plugins?: LogicPluginFactories<Deps, Plugins>;
}

/** Cleanup started before initialization finished, so initialization stopped. */
export class InitializationCancelledError extends Error {
  constructor() {
    super("Logic cleanup started before initialization completed");
    this.name = "InitializationCancelledError";
  }
}

/**
 * The inputs a Logic receives from its owner: the type of `initialInputs` in
 * the Logic's deps, or `unknown` when the deps have none.
 */
export type LogicInputs<Deps> = (Deps & {
  initialInputs?: unknown;
})["initialInputs"];

type LifecycleState =
  "new" | "initializing" | "initialized" | "failed" | "cleaning" | "cleaned";

interface RunningTask<State> {
  run: number;
  before: Partial<State>;
}

export type TaskState = "pristine" | "running" | "success" | "error";

type Exactly<Actual, Expected> = [Actual] extends [Expected]
  ? [Expected] extends [Actual]
    ? true
    : false
  : false;

/**
 * The messages for single fields of what a task sent, by each field's path. A
 * task that sends a form can hold them in state as `<name>FieldErrors`.
 */
export type TaskFieldErrors = Readonly<Record<string, string>>;

/** A field errors entry, when the state has one, must have the right type. */
type FieldErrorsFit<
  State,
  Name extends string,
> = `${Name}FieldErrors` extends keyof State
  ? Exactly<State[`${Name}FieldErrors`], TaskFieldErrors | null>
  : true;

/**
 * Every name `foo` for which the state has both `fooState: TaskState` and
 * `fooError: string | null`. A name without both fields does not compile. The
 * state can also have `fooFieldErrors: TaskFieldErrors | null`.
 */
export type TaskName<State> = {
  [Key in keyof State & string]: Key extends `${infer Name}State`
    ? `${Name}Error` extends keyof State
      ? Exactly<State[Key], TaskState> extends true
        ? Exactly<State[`${Name}Error`], string | null> extends true
          ? FieldErrorsFit<State, Name> extends true
            ? Name
            : never
          : never
        : never
      : never
    : never;
}[keyof State & string];

/**
 * The field messages that a failure carries. A failed request has them when
 * the backend refused single fields of its input.
 */
export function readFieldErrors(error: unknown): TaskFieldErrors | null {
  if (
    typeof error !== "object" ||
    error === null ||
    !("issues" in error) ||
    !Array.isArray(error.issues)
  ) {
    return null;
  }

  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues as unknown[]) {
    if (
      typeof issue === "object" &&
      issue !== null &&
      "path" in issue &&
      typeof issue.path === "string" &&
      "message" in issue &&
      typeof issue.message === "string"
    ) {
      // The first message for a field is the one to show.
      fieldErrors[issue.path] ??= issue.message;
    }
  }
  return Object.keys(fieldErrors).length > 0 ? fieldErrors : null;
}

function sameEntries(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) {
    return false;
  }
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) =>
        Object.hasOwn(b, key) &&
        Object.is(
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key],
        ),
    )
  );
}

export type LogicSelection<Value> = {
  readonly track?: boolean;
  readonly equals?: (previous: Value, next: Value) => boolean;
  readonly source: {
    readonly state: object;
    subscribe(listener: () => void): Unsubscribe;
  };
  readonly family?: object;
  readonly key?: PropertyKey;
} & (
  | { compute(observe?: <T extends object>(state: T) => T): Value }
  | { inputs(): unknown[]; project(...inputs: unknown[]): Value }
);

export abstract class Logic<
  Deps,
  State extends object,
  Event = never,
  Plugins extends Record<string, LogicPluginLifecycle> = Record<string, never>,
> implements LogicPluginLifecycle {
  readonly events = new EventEmitter<Event>();
  readonly plugins: Readonly<Plugins>;

  protected readonly deps: Deps;
  private abortController = new AbortController();
  private currentState: State;
  private inputsValue: LogicInputs<Deps>;
  private readonly stateListeners = new Set<() => void>();
  private cleanupCallbacks = new Set<Unsubscribe>();
  private lifecycleState: LifecycleState = "new";
  /** Each initialize after a cleanup starts a new run on the same state. */
  private run = 0;
  private readonly runningTasks = new Map<string, RunningTask<State>>();
  private initializationPromise?: Promise<void>;
  private cleanupPromise: Promise<void> | undefined;
  private activeValue = true;
  private activeWaiters: (() => void)[] = [];

  constructor(options: LogicOptions<Deps, State, Plugins>) {
    this.deps = options.deps;
    this.inputsValue = (options.deps as { initialInputs?: unknown })
      ?.initialInputs as LogicInputs<Deps>;
    this.currentState = { ...options.initialState };
    this.plugins = this.createPluginInstances(options.plugins, options.deps);
  }

  get state(): Readonly<State> {
    return this.currentState;
  }

  protected get select(): ReturnType<typeof createSelect<State>> {
    return createSelect<State>(this);
  }

  /** The latest inputs from the owner, first `initialInputs` from the deps. */
  protected get currentInputs(): LogicInputs<Deps> {
    return this.inputsValue;
  }

  /**
   * Only the owning hook calls this, after each commit. Equal inputs (the same
   * keys, each value the same by `Object.is`) are ignored, and so is a call
   * from the start of a cleanup until `initialize()` starts the Logic again.
   */
  receiveInputs(inputs: LogicInputs<Deps>): void {
    const previous = this.inputsValue;
    if (this.isClosed() || sameEntries(previous, inputs)) {
      return;
    }

    this.inputsValue = inputs;
    this.onInputsChange(previous);
  }

  /** Not called for the first inputs: they arrive as `deps.initialInputs`. */
  protected onInputsChange(_previous: LogicInputs<Deps>): void {}

  /**
   * False while the route of the Logic is hidden in a keep-alive scope. A
   * hidden Logic keeps its state and its cache subscriptions, but it handles
   * no shortcuts, sets no document title, and runs no polls.
   */
  get isActive(): boolean {
    return this.activeValue;
  }

  /**
   * Only the owning hook calls this, when the keep-alive scope hides or shows
   * the route. The Logic gives the value to its plugins.
   */
  receiveActive(active: boolean): void {
    if (this.isClosed() || active === this.activeValue) {
      return;
    }
    this.activeValue = active;
    for (const plugin of Object.values(this.plugins)) {
      plugin.receiveActive?.(active);
    }
    if (active) {
      this.releaseActiveWaiters();
    }
    this.onActiveChange(active);
  }

  protected onActiveChange(_active: boolean): void {}

  /**
   * Resolves when the Logic is active, at once when it is. A poll waits for it
   * before each round. It also resolves when cleanup starts, so check the
   * signal after the wait.
   */
  protected whenActive(): Promise<void> {
    if (this.activeValue || this.isClosed()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => this.activeWaiters.push(resolve));
  }

  private releaseActiveWaiters(): void {
    const waiters = this.activeWaiters;
    this.activeWaiters = [];
    for (const resolve of waiters) {
      resolve();
    }
  }

  /**
   * Aborts when cleanup starts. Pass it to requests and other async work so
   * teardown cancels them. A restart gives a new signal, so async work must
   * keep the signal that it started with.
   */
  protected get signal(): AbortSignal {
    return this.abortController.signal;
  }

  /**
   * Also takes a listener after cleanup, because an Activity that shows again
   * subscribes its observers before the Logic starts again. `setState` calls
   * no listener while the Logic is closed.
   */
  subscribe(listener: () => void): Unsubscribe {
    this.stateListeners.add(listener);
    let subscribed = true;
    return () => {
      if (!subscribed) {
        return;
      }
      subscribed = false;
      this.stateListeners.delete(listener);
    };
  }

  /**
   * Ignored from the start of a cleanup until a restart, so late async work
   * cannot change state while the Logic is closed. After a restart, it takes
   * calls again, also from the work of the earlier run.
   */
  protected setState(updates: Partial<State>): void {
    if (this.isClosed()) {
      return;
    }

    const currentState = this.currentState;
    const hasChangedValue = Object.entries(updates).some(
      ([key, value]) => !Object.is(currentState[key as keyof State], value),
    );
    if (!hasChangedValue) {
      return;
    }

    this.currentState = { ...currentState, ...updates };
    const listeners = Array.from(this.stateListeners);
    for (const listener of listeners) {
      listener();
    }
  }

  /**
   * Run one async operation and record its progress in `<name>State` and
   * `<name>Error`. A call made while the same task is running does nothing.
   * A failure is recorded in state and never thrown to the caller.
   *
   * When the state also has `<name>FieldErrors`, a failure that names single
   * fields puts their messages there, and every other outcome sets it to
   * `null`.
   *
   * A task that a cleanup interrupted records nothing when it ends after a
   * restart. The restart gives its fields the values from before it started.
   */
  protected async executeTask<E>(
    name: TaskName<State>,
    task: () => Promise<void> | Effect.Effect<void, E>,
  ): Promise<void> {
    const stateKey = `${name}State` as keyof State;
    const errorKey = `${name}Error` as keyof State;
    const fieldErrorsKey = `${name}FieldErrors` as keyof State;
    if (this.currentState[stateKey] === "running") {
      return;
    }

    const fieldErrors = (value: TaskFieldErrors | null) =>
      fieldErrorsKey in this.currentState ? { [fieldErrorsKey]: value } : {};
    const signal = this.signal;
    const current = this.currentState;
    const runningTask: RunningTask<State> = {
      run: this.run,
      before: {
        [stateKey]: current[stateKey],
        [errorKey]: current[errorKey],
        ...(fieldErrorsKey in current
          ? { [fieldErrorsKey]: current[fieldErrorsKey] }
          : {}),
      } as Partial<State>,
    };
    this.runningTasks.set(name, runningTask);
    this.setState({
      [stateKey]: "running",
      [errorKey]: null,
      ...fieldErrors(null),
    } as Partial<State>);
    try {
      const outcome = await runTask({ task, signal, deps: this.deps, name });
      // A reset can clear or replace the task without restarting the Logic.
      if (
        runningTask.run !== this.run ||
        this.runningTasks.get(name) !== runningTask ||
        this.currentState[stateKey] !== "running"
      ) {
        return;
      }
      if (outcome.kind === "success") {
        this.setState({ [stateKey]: "success" } as Partial<State>);
      } else if (outcome.kind === "interrupted") {
        this.setState(runningTask.before);
      } else {
        // After cleanup starts, setState ignores this, so a cancelled task
        // records no error.
        this.setState({
          [stateKey]: "error",
          [errorKey]: outcome.message,
          ...fieldErrors(
            outcome.kind === "error" ? readFieldErrors(outcome.error) : null,
          ),
        } as Partial<State>);
      }
    } finally {
      // While the Logic is closed, setState ignored the end of the task, so
      // the record stays for restoreInterruptedTasks.
      if (!this.isClosed() && this.runningTasks.get(name) === runningTask) {
        this.runningTasks.delete(name);
      }
    }
  }

  /**
   * Initialize plugins, then this Logic. Rejects with
   * InitializationCancelledError when cleanup starts first.
   *
   * After a cleanup, it starts the Logic again with the state that it kept,
   * as React starts the effects of a hidden Activity again when it shows it.
   * The new run waits for the cleanup to end, and has a new `signal`.
   *
   * Only the owner calls this: `useLogic` in the frontend, `initializeLogic`
   * or a script in the backend, or a test. A call from the Logic's own
   * methods after a cleanup starts a second run.
   */
  initialize(): Promise<void> {
    if (this.lifecycleState === "initialized") {
      return Promise.resolve();
    }
    if (this.lifecycleState === "initializing" && this.initializationPromise) {
      return this.initializationPromise;
    }

    const previousCleanup = this.cleanupPromise;
    if (this.lifecycleState !== "new") {
      this.run += 1;
      this.cleanupPromise = undefined;
      this.abortController = new AbortController();
      this.cleanupCallbacks = new Set();
    }
    this.lifecycleState = "initializing";
    this.restoreInterruptedTasks();
    const run = this.run;
    const start = previousCleanup
      ? previousCleanup.catch(() => undefined)
      : Promise.resolve();
    const promise = start.then(() => this.runInitialize(run));
    this.initializationPromise = promise;
    return promise;
  }

  protected async onInitialize(): Promise<void> {}

  protected async onCleanup(): Promise<void> {}

  protected listen<OtherEvent>(
    emitter: Pick<EventEmitter<OtherEvent>, "listen">,
    listener: EventListener<OtherEvent>,
  ): Unsubscribe {
    return this.registerCleanup(emitter.listen(listener));
  }

  protected registerCleanup(cleanup: Unsubscribe): Unsubscribe {
    if (this.isClosed()) {
      cleanup();
      return () => undefined;
    }

    // The cleanup of this run takes the callback, also after a restart.
    const cleanupCallbacks = this.cleanupCallbacks;
    let registered = true;
    const runOnce = () => {
      if (!registered) {
        return;
      }
      registered = false;
      cleanupCallbacks.delete(runOnce);
      cleanup();
    };
    cleanupCallbacks.add(runOnce);
    return runOnce;
  }

  cleanup(): Promise<void> {
    if (this.cleanupPromise) {
      return this.cleanupPromise;
    }

    this.lifecycleState = "cleaning";
    this.abortController.abort();
    // An onInitialize that waits in whenActive() would hold the cleanup back
    // for good, so release it before the wait for the initialization.
    this.releaseActiveWaiters();
    const initializationPromise = this.initializationPromise;
    const run = this.run;
    const cleanupCallbacks = this.cleanupCallbacks;
    const listeners = Array.from(this.stateListeners);
    const promise = (async () => {
      if (initializationPromise) {
        await initializationPromise.catch(() => undefined);
      }
      await this.performCleanup(run, cleanupCallbacks, listeners);
    })();
    this.cleanupPromise = promise;
    return promise;
  }

  private isClosed(): boolean {
    return (
      this.lifecycleState === "failed" ||
      this.lifecycleState === "cleaning" ||
      this.lifecycleState === "cleaned"
    );
  }

  /** A later run also stops this one, so that only the last run initializes. */
  private throwIfCleanupStarted(run: number): void {
    if (this.lifecycleState !== "initializing" || run !== this.run) {
      throw new InitializationCancelledError();
    }
  }

  /**
   * A task that the last run left running gets back the fields from before it
   * started. A cleanup can interrupt a task and stop its last write, and a
   * task that stays `running` cannot start again.
   */
  private restoreInterruptedTasks(): void {
    const updates: Partial<State> = {};
    for (const [name, task] of this.runningTasks) {
      if (task.run === this.run) {
        continue;
      }
      this.runningTasks.delete(name);
      if (this.currentState[`${name}State` as keyof State] === "running") {
        Object.assign(updates, task.before);
      }
    }
    this.setState(updates);
  }

  private async runInitialize(run: number): Promise<void> {
    try {
      for (const plugin of Object.values(this.plugins)) {
        this.throwIfCleanupStarted(run);
        await plugin.initialize();
      }

      this.throwIfCleanupStarted(run);
      await this.onInitialize();
      this.throwIfCleanupStarted(run);
      this.lifecycleState = "initialized";
    } catch (initializationError) {
      if (this.lifecycleState === "cleaning" || run !== this.run) {
        throw initializationError;
      }

      this.lifecycleState = "failed";
      this.abortController.abort();
      const cleanupPromise = this.performCleanup(
        run,
        this.cleanupCallbacks,
        Array.from(this.stateListeners),
      );
      this.cleanupPromise = cleanupPromise;

      try {
        await cleanupPromise;
      } catch (cleanupError) {
        // oxlint-disable-next-line eslint/preserve-caught-error -- The cause is in the AggregateError options.
        throw new AggregateError(
          [initializationError, cleanupError],
          "Logic initialization and cleanup failed",
          { cause: initializationError },
        );
      }

      throw initializationError;
    }
  }

  /**
   * Removes only the state listeners from before the cleanup started. An
   * observer can subscribe again while the cleanup runs.
   */
  private async performCleanup(
    run: number,
    cleanupCallbacks: Set<Unsubscribe>,
    listeners: (() => void)[],
  ): Promise<void> {
    const errors: unknown[] = [];
    this.releaseActiveWaiters();

    try {
      await this.onCleanup();
    } catch (error) {
      errors.push(error);
    }

    // The callback that was registered last runs first.
    const callbacks = Array.from(cleanupCallbacks);
    callbacks.reverse();
    for (const cleanup of callbacks) {
      cleanupCallbacks.delete(cleanup);
      try {
        cleanup();
      } catch (error) {
        errors.push(error);
      }
    }

    // Plugin cleanup is idempotent, so a plugin that already rolled back is safe.
    const plugins = Object.values(this.plugins);
    plugins.reverse();
    for (const plugin of plugins) {
      try {
        await plugin.cleanup();
      } catch (error) {
        errors.push(error);
      }
    }

    for (const listener of listeners) {
      this.stateListeners.delete(listener);
    }
    // A restart during this cleanup keeps the event listeners of the new run.
    if (run === this.run) {
      this.events.clear();
      this.lifecycleState = "cleaned";
    }

    if (errors.length > 0) {
      throw new AggregateError(errors, "Logic cleanup failed");
    }
  }

  private createPluginInstances(
    factories: LogicPluginFactories<Deps, Plugins> | undefined,
    deps: Deps,
  ): Readonly<Plugins> {
    const plugins: Record<string, LogicPluginLifecycle> = {};
    for (const [name, createPlugin] of Object.entries(factories ?? {})) {
      plugins[name] = createPlugin(deps);
    }
    return Object.freeze(plugins) as Plugins;
  }
}
