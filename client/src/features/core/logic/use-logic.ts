import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  // oxlint-disable-next-line stack/no-component-state -- This state holds the owned Logic instance, not UI state.
  useState,
} from "react";
import { InitializationCancelledError } from "@app/common/features/core/logic/logic";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { useFrontendApp } from "../ui/frontend-app-context.js";
import {
  useLogicState,
  type LogicStateStore,
} from "@app/common/features/core/logic/use-logic-state";
import { KeepAliveContext } from "./keep-alive-context.js";

export interface OwnedLogic<
  State extends object,
> extends LogicStateStore<State> {
  initialize(): Promise<void>;
  cleanup(): Promise<void>;
  receiveActive?(active: boolean): void;
}

type LogicErrorHandler = (error: unknown) => void | Promise<void>;

export interface UseLogicOptions<Deps, Instance extends OwnedLogic<object>> {
  LogicClass: new (deps: Deps) => Instance;
  /**
   * Compared by value: plain objects and arrays by their entries, anything else
   * by identity. A changed value creates a new Logic instance. Do not put a
   * function or a class instance that is new on each render here; pass it
   * through `inputs`, or through `initialInputs` when the Logic needs only the
   * first value.
   */
  deps: Deps;
  /** Receives a failed initialization or cleanup. Without it, the logger does. */
  onError?: LogicErrorHandler | undefined;
}

export interface UseLogicWithInputsOptions<
  Deps,
  Inputs,
  Instance extends OwnedLogic<object>,
> {
  LogicClass: new (deps: Deps & { initialInputs: Inputs }) => Instance;
  /**
   * Compared by value: plain objects and arrays by their entries, anything else
   * by identity. A changed value creates a new Logic instance. Do not put a
   * function or a class instance that is new on each render here; pass it
   * through `inputs`, or through `initialInputs` when the Logic needs only the
   * first value.
   */
  deps: Deps;
  /**
   * Passed to the constructor as `deps.initialInputs`. The Logic never sees a
   * later value. Use `inputs` for values that change.
   */
  initialInputs: Inputs;
  inputs?: never;
  /** Receives a failed initialization or cleanup. Without it, the logger does. */
  onError?: LogicErrorHandler | undefined;
}

export interface InputsReceiver<Inputs> {
  receiveInputs(inputs: Inputs): void;
}

export interface UseLogicWithChangingInputsOptions<
  Deps,
  Inputs,
  Instance extends OwnedLogic<object> & InputsReceiver<Inputs>,
> {
  LogicClass: new (deps: Deps & { initialInputs: Inputs }) => Instance;
  /**
   * Compared by value: plain objects and arrays by their entries, anything else
   * by identity. A changed value creates a new Logic instance. Do not put a
   * function or a class instance that is new on each render here; pass it
   * through `inputs`.
   */
  deps: Deps;
  /**
   * Passed to the constructor as `deps.initialInputs`, then to the Logic's
   * `receiveInputs` after each commit. A changed value does not create a new
   * instance.
   */
  inputs: Inputs;
  initialInputs?: never;
  /** Receives a failed initialization or cleanup. Without it, the logger does. */
  onError?: LogicErrorHandler | undefined;
}

type AnyUseLogicOptions<Instance extends OwnedLogic<object>> =
  | UseLogicOptions<unknown, Instance>
  | UseLogicWithInputsOptions<unknown, unknown, Instance>
  | UseLogicWithChangingInputsOptions<
      unknown,
      unknown,
      Instance & InputsReceiver<unknown>
    >;

interface UseLogicResult<Instance extends OwnedLogic<object>> {
  logic: Instance;
  state: Instance["state"];
}

interface OwnedInstance<Instance> {
  LogicClass: unknown;
  deps: unknown;
  logic: Instance;
  rebuilds?: RebuildStreak;
}

/** Development only: rebuilds of one hook call caused by changed deps. */
interface RebuildStreak {
  /** The same object for all rebuilds of one hook call. */
  owner: object;
  count: number;
  lastAt: number;
}

interface LogicOwner {
  activeEffects: number;
  errorHandler: LogicErrorHandler | undefined;
  logger: LoggerServiceInterface;
  initializationAttempted: boolean;
  initialization?: Promise<void>;
  reportedErrors: WeakSet<object>;
  /** Cancels the cleanup that a hidden keep-alive scope holds back. */
  cancelDeferredCleanup?: () => void;
  /** The hook cleaned up the Logic, and a later commit can start it again. */
  stopped: boolean;
}

function initializeLogic(logic: OwnedLogic<object>, owner: LogicOwner): void {
  try {
    owner.initialization = logic.initialize();
    void owner.initialization.catch((error: unknown) => {
      // Unmounting before initialization finishes is expected.
      if (!(error instanceof InitializationCancelledError)) {
        reportError(error, owner);
      }
    });
  } catch (error) {
    reportError(error, owner);
  }
}

function reportDefaultError(error: unknown, owner: LogicOwner): void {
  owner.logger.error("A UI Logic failed to initialize or clean up", { error });
}

function reportError(error: unknown, owner: LogicOwner): void {
  if (typeof error === "object" && error !== null) {
    if (owner.reportedErrors.has(error)) {
      return;
    }
    owner.reportedErrors.add(error);
  }

  if (!owner.errorHandler) {
    reportDefaultError(error, owner);
    return;
  }

  try {
    void Promise.resolve(owner.errorHandler(error)).catch(
      (handlerError: unknown) => {
        reportDefaultError(
          new AggregateError(
            [error, handlerError],
            "The Logic error handler failed",
          ),
          owner,
        );
      },
    );
  } catch (handlerError) {
    reportDefaultError(
      new AggregateError(
        [error, handlerError],
        "The Logic error handler failed",
      ),
      owner,
    );
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

type Pairs = [unknown, unknown][];

const hasPair = (pairs: Pairs, a: unknown, b: unknown) =>
  pairs.some(([first, second]) => first === a && second === b);

/**
 * A component passes a new object literal as `deps` on each render, so plain
 * objects and arrays compare by their entries. A service or a function has no
 * value to compare, so it must be the same instance.
 *
 * `pairs` holds each pair of objects that the comparison entered. A plain object
 * can refer to itself, and without `pairs` the comparison of two such objects
 * never ends. A pair that it meets again counts as the same: when an entry of
 * the pair differs, the first visit of the pair finds it.
 */
function sameDeps(a: unknown, b: unknown, pairs: Pairs = []): boolean {
  if (Object.is(a, b) || hasPair(pairs, a, b)) {
    return true;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      return false;
    }
    pairs.push([a, b]);
    for (let index = 0; index < a.length; index += 1) {
      if (!sameDeps(a[index], b[index], pairs)) {
        return false;
      }
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) {
      return false;
    }
    pairs.push([a, b]);
    for (const key of keys) {
      if (!Object.hasOwn(b, key) || !sameDeps(a[key], b[key], pairs)) {
        return false;
      }
    }
    return true;
  }
  return false;
}

// It skips a pair that it entered before, for the reason that `sameDeps` gives.
function findDifference(
  a: unknown,
  b: unknown,
  path: string,
  pairs: Pairs = [],
): string {
  pairs.push([a, b]);
  const differs = (x: unknown, y: unknown) =>
    !sameDeps(x, y) && !hasPair(pairs, x, y);
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    for (let index = 0; index < a.length; index += 1) {
      if (differs(a[index], b[index])) {
        return findDifference(a[index], b[index], `${path}[${index}]`, pairs);
      }
    }
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    for (const key of Object.keys(a)) {
      if (!Object.hasOwn(b, key) || differs(a[key], b[key])) {
        return findDifference(a[key], b[key], `${path}.${key}`, pairs);
      }
    }
    for (const key of Object.keys(b)) {
      if (!Object.hasOwn(a, key)) {
        return `${path}.${key}`;
      }
    }
  }
  return path;
}

// Some bundlers do not define import.meta.env.
const isDevelopment = import.meta.env?.DEV === true;
const rebuildLimit = 10;
const rebuildGapMs = 1000;
const warnedOwners = new WeakSet<object>();

/**
 * Development only. Counts rebuilds that follow each other within a short time
 * and warns once per hook call when there are too many. It runs during render
 * because a value that is new on each render rebuilds the Logic again before
 * React commits, so no effect would run.
 */
function trackRebuild(
  previous: OwnedInstance<unknown>,
  next: OwnedInstance<unknown>,
  logger: LoggerServiceInterface,
): RebuildStreak {
  const now = Date.now();
  const streak = previous.rebuilds;
  const owner = streak?.owner ?? {};
  const count =
    streak && now - streak.lastAt < rebuildGapMs ? streak.count + 1 : 1;
  if (count >= rebuildLimit && !warnedOwners.has(owner)) {
    warnedOwners.add(owner);
    logger.warn(
      "A UI Logic was rebuilt many times in a row because a deps value was new each time. Pass that value through inputs.",
      {
        logic: (next.LogicClass as { name?: string }).name,
        changedDeps: findDifference(previous.deps, next.deps, "deps"),
        rebuilds: count,
      },
    );
  }
  return { owner, count, lastAt: now };
}

function createLogic<Instance extends OwnedLogic<object>>(
  options: AnyUseLogicOptions<Instance>,
): OwnedInstance<Instance> {
  const { LogicClass, deps } = options;
  const construct = LogicClass as new (deps: unknown) => Instance;
  const logic =
    "inputs" in options || "initialInputs" in options
      ? new construct({
          ...(deps as object),
          initialInputs:
            "inputs" in options ? options.inputs : options.initialInputs,
        })
      : new construct(deps);
  return { LogicClass, deps, logic };
}

/**
 * Create and own one Logic instance for the lifetime of the current class and
 * dependency values. Constructors and plugin factories must be pure.
 * A hidden Activity cleans up the Logic and keeps its state. When the Activity
 * shows again, the same instance initializes again. Inside the scope of a
 * route that `KeepAliveOutlet` keeps, the hook holds the cleanup back until the
 * outlet drops the route, and it tells the Logic when the route hides and
 * shows.
 */
export function useLogic<Deps, Instance extends OwnedLogic<object>>(
  options: UseLogicOptions<Deps, Instance>,
): UseLogicResult<Instance>;
export function useLogic<Deps, Inputs, Instance extends OwnedLogic<object>>(
  options: UseLogicWithInputsOptions<Deps, Inputs, Instance>,
): UseLogicResult<Instance>;
export function useLogic<
  Deps,
  Inputs,
  Instance extends OwnedLogic<object> & InputsReceiver<Inputs>,
>(
  options: UseLogicWithChangingInputsOptions<Deps, Inputs, Instance>,
): UseLogicResult<Instance>;
export function useLogic<Instance extends OwnedLogic<object>>(
  options: AnyUseLogicOptions<Instance>,
): UseLogicResult<Instance> {
  const { LogicClass, deps, onError } = options;
  // Held in state, not useMemo, so the inputs can be read without being a
  // dependency. Only a new class or changed deps values create a new instance.
  const [owned, setOwned] = useState(() => createLogic(options));
  const { logger } = useFrontendApp().services;
  let logic = owned.logic;
  if (owned.LogicClass !== LogicClass || !sameDeps(owned.deps, deps)) {
    let next = createLogic(options);
    if (isDevelopment && owned.LogicClass === LogicClass) {
      next = { ...next, rebuilds: trackRebuild(owned, next, logger) };
    }
    logic = next.logic;
    setOwned(next);
  }
  const ownersRef = useRef(new WeakMap<object, LogicOwner>());
  const keepAliveScope = useContext(KeepAliveContext);

  const state = useLogicState(logic) as Instance["state"];

  const hasInputs = "inputs" in options;
  const inputs = hasInputs ? options.inputs : undefined;
  // Effect: gives the inputs of each commit to the Logic before paint. It has
  // no dependency list, so that no commit is missed. It first starts a Logic
  // that a hidden Activity stopped, because a stopped Logic takes no inputs.
  useLayoutEffect(() => {
    const owner = ownersRef.current.get(logic);
    if (owner?.stopped) {
      owner.stopped = false;
      initializeLogic(logic, owner);
    }
    if (hasInputs) {
      (logic as Instance & InputsReceiver<unknown>).receiveInputs(inputs);
    }
  });

  // Effect: initializes the Logic after commit, and cleans it up after
  // unmount, when a new Logic replaces it, or when an Activity hides it.
  useEffect(() => {
    const owners = ownersRef.current;
    let owner = owners.get(logic);
    if (!owner) {
      owner = {
        activeEffects: 0,
        errorHandler: onError,
        logger,
        initializationAttempted: false,
        reportedErrors: new WeakSet<object>(),
        stopped: false,
      };
      owners.set(logic, owner);
    }
    owner.activeEffects += 1;
    owner.errorHandler = onError;
    owner.logger = logger;
    owner.cancelDeferredCleanup?.();
    owner.cancelDeferredCleanup = undefined;
    logic.receiveActive?.(!keepAliveScope?.state.hidden);

    if (!owner.initializationAttempted) {
      owner.initializationAttempted = true;
      initializeLogic(logic, owner);
    }

    const stop = () => {
      owner.stopped = true;
      try {
        void logic.cleanup().catch((error: unknown) => {
          reportError(error, owner);
        });
      } catch (error) {
        reportError(error, owner);
      }
    };

    return () => {
      owner.activeEffects -= 1;
      // The outlet gives the scope its new `hidden` value in a layout effect,
      // so the scope has it before this cleanup runs.
      if (keepAliveScope?.state.hidden) {
        logic.receiveActive?.(false);
      }
      // Strict Mode runs the effect again before this microtask, so the
      // Logic is not cleaned up. Unmount and a hidden Activity clean it up,
      // except in a route that the outlet keeps: there the cleanup waits
      // until the outlet drops the route.
      queueMicrotask(() => {
        if (owner.activeEffects !== 0 || owner.stopped) {
          return;
        }
        if (keepAliveScope?.state.hidden && !keepAliveScope.isDropped) {
          owner.cancelDeferredCleanup = keepAliveScope.deferCleanup(() => {
            if (owner.activeEffects === 0 && !owner.stopped) {
              stop();
            }
          });
          return;
        }
        stop();
      });
    };
  }, [logic, onError, logger, keepAliveScope]);

  return { logic, state };
}
