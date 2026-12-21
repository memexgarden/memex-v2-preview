// Native ownership of template core without a DOM App; upstream candidate.
import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    useSyncExternalStore,
} from 'react'
import type { Unsubscribe } from '@app/common/features/core/events/event-emitter'
import { InitializationCancelledError } from '@app/common/features/core/logic/logic'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { useNativeLogicLogger } from './native-logic-context'

export interface LogicStateStore<State extends object> {
    readonly state: Readonly<State>
    subscribe(listener: () => void): Unsubscribe
}

export interface OwnedLogic<
    State extends object,
> extends LogicStateStore<State> {
    initialize(): Promise<void>
    cleanup(): Promise<void>
}

type LogicErrorHandler = (error: unknown) => void | Promise<void>

export interface UseLogicOptions<Deps, Instance extends OwnedLogic<object>> {
    LogicClass: new (deps: Deps) => Instance
    /**
     * Compared by value: plain objects and arrays by their entries, anything else
     * by identity. A changed value creates a new Logic instance. Do not put a
     * function or a class instance that is new on each render here; pass it
     * through `inputs`, or through `initialInputs` when the Logic needs only the
     * first value.
     */
    deps: Deps
    /** Receives a failed initialization or cleanup. Without it, the logger does. */
    onError?: LogicErrorHandler | undefined
}

export interface UseLogicWithInputsOptions<
    Deps,
    Inputs,
    Instance extends OwnedLogic<object>,
> {
    LogicClass: new (deps: Deps & { initialInputs: Inputs }) => Instance
    /**
     * Compared by value: plain objects and arrays by their entries, anything else
     * by identity. A changed value creates a new Logic instance. Do not put a
     * function or a class instance that is new on each render here; pass it
     * through `inputs`, or through `initialInputs` when the Logic needs only the
     * first value.
     */
    deps: Deps
    /**
     * Passed to the constructor as `deps.initialInputs`. The Logic never sees a
     * later value. Use `inputs` for values that change.
     */
    initialInputs: Inputs
    inputs?: never
    /** Receives a failed initialization or cleanup. Without it, the logger does. */
    onError?: LogicErrorHandler | undefined
}

export interface InputsReceiver<Inputs> {
    receiveInputs(inputs: Inputs): void
}

export interface UseLogicWithChangingInputsOptions<
    Deps,
    Inputs,
    Instance extends OwnedLogic<object> & InputsReceiver<Inputs>,
> {
    LogicClass: new (deps: Deps & { initialInputs: Inputs }) => Instance
    /**
     * Compared by value: plain objects and arrays by their entries, anything else
     * by identity. A changed value creates a new Logic instance. Do not put a
     * function or a class instance that is new on each render here; pass it
     * through `inputs`.
     */
    deps: Deps
    /**
     * Passed to the constructor as `deps.initialInputs`, then to the Logic's
     * `receiveInputs` after each commit. A changed value does not create a new
     * instance.
     */
    inputs: Inputs
    initialInputs?: never
    /** Receives a failed initialization or cleanup. Without it, the logger does. */
    onError?: LogicErrorHandler | undefined
}

type AnyUseLogicOptions<Instance extends OwnedLogic<object>> =
    | UseLogicOptions<unknown, Instance>
    | UseLogicWithInputsOptions<unknown, unknown, Instance>
    | UseLogicWithChangingInputsOptions<
          unknown,
          unknown,
          Instance & InputsReceiver<unknown>
      >

interface UseLogicResult<Instance extends OwnedLogic<object>> {
    logic: Instance
    state: Instance['state']
}

interface OwnedInstance<Instance> {
    LogicClass: unknown
    deps: unknown
    logic: Instance
    rebuilds?: RebuildStreak
}

/** Development only: rebuilds of one hook call caused by changed deps. */
interface RebuildStreak {
    /** The same object for all rebuilds of one hook call. */
    owner: object
    count: number
    lastAt: number
}

interface LogicOwner {
    activeEffects: number
    errorHandler: LogicErrorHandler | undefined
    logger: LoggerServiceInterface
    initializationAttempted: boolean
    initialization?: Promise<void>
    reportedErrors: WeakSet<object>
}

function reportDefaultError(error: unknown, owner: LogicOwner): void {
    owner.logger.error('A UI Logic failed to initialize or clean up', { error })
}

function reportError(error: unknown, owner: LogicOwner): void {
    if (typeof error === 'object' && error !== null) {
        if (owner.reportedErrors.has(error)) {
            return
        }
        owner.reportedErrors.add(error)
    }

    if (!owner.errorHandler) {
        reportDefaultError(error, owner)
        return
    }

    try {
        void Promise.resolve(owner.errorHandler(error)).catch(
            (handlerError: unknown) => {
                reportDefaultError(
                    new AggregateError(
                        [error, handlerError],
                        'The Logic error handler failed',
                    ),
                    owner,
                )
            },
        )
    } catch (handlerError) {
        reportDefaultError(
            new AggregateError(
                [error, handlerError],
                'The Logic error handler failed',
            ),
            owner,
        )
    }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null) {
        return false
    }
    const prototype: unknown = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
}

/**
 * A component passes a new object literal as `deps` on each render, so plain
 * objects and arrays compare by their entries. A service or a function has no
 * value to compare, so it must be the same instance.
 */
function sameDeps(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) {
        return true
    }
    if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length) {
            return false
        }
        for (let index = 0; index < a.length; index += 1) {
            if (!sameDeps(a[index], b[index])) {
                return false
            }
        }
        return true
    }
    if (isPlainObject(a) && isPlainObject(b)) {
        const keys = Object.keys(a)
        if (keys.length !== Object.keys(b).length) {
            return false
        }
        for (const key of keys) {
            if (!Object.hasOwn(b, key) || !sameDeps(a[key], b[key])) {
                return false
            }
        }
        return true
    }
    return false
}

function findDifference(a: unknown, b: unknown, path: string): string {
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
        for (let index = 0; index < a.length; index += 1) {
            if (!sameDeps(a[index], b[index])) {
                return findDifference(a[index], b[index], `${path}[${index}]`)
            }
        }
    }
    if (isPlainObject(a) && isPlainObject(b)) {
        for (const key of Object.keys(a)) {
            if (!Object.hasOwn(b, key) || !sameDeps(a[key], b[key])) {
                return findDifference(a[key], b[key], `${path}.${key}`)
            }
        }
        for (const key of Object.keys(b)) {
            if (!Object.hasOwn(a, key)) {
                return `${path}.${key}`
            }
        }
    }
    return path
}

const rebuildLimit = 10
const rebuildGapMs = 1000
const warnedOwners = new WeakSet<object>()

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
    const now = Date.now()
    const streak = previous.rebuilds
    const owner = streak?.owner ?? {}
    const count =
        streak && now - streak.lastAt < rebuildGapMs ? streak.count + 1 : 1
    if (count >= rebuildLimit && !warnedOwners.has(owner)) {
        warnedOwners.add(owner)
        logger.warn(
            'A UI Logic was rebuilt many times in a row because a deps value was new each time. Pass that value through inputs.',
            {
                logic: (next.LogicClass as { name?: string }).name,
                changedDeps: findDifference(previous.deps, next.deps, 'deps'),
                rebuilds: count,
            },
        )
    }
    return { owner, count, lastAt: now }
}

function createLogic<Instance extends OwnedLogic<object>>(
    options: AnyUseLogicOptions<Instance>,
): OwnedInstance<Instance> {
    const { LogicClass, deps } = options
    const construct = LogicClass as new (deps: unknown) => Instance
    const logic =
        'inputs' in options || 'initialInputs' in options
            ? new construct({
                  ...(deps as object),
                  initialInputs:
                      'inputs' in options
                          ? options.inputs
                          : options.initialInputs,
              })
            : new construct(deps)
    return { LogicClass, deps, logic }
}

/**
 * Create and own one Logic instance for the lifetime of the current class and
 * dependency values. Constructors and plugin factories must be pure.
 * If React disconnects and later reconnects the effect, the Logic can
 * initialize again after cleanup with its existing state.
 */
export function useNativeLogic<Deps, Instance extends OwnedLogic<object>>(
    options: UseLogicOptions<Deps, Instance>,
): UseLogicResult<Instance>
export function useNativeLogic<
    Deps,
    Inputs,
    Instance extends OwnedLogic<object>,
>(
    options: UseLogicWithInputsOptions<Deps, Inputs, Instance>,
): UseLogicResult<Instance>
export function useNativeLogic<
    Deps,
    Inputs,
    Instance extends OwnedLogic<object> & InputsReceiver<Inputs>,
>(
    options: UseLogicWithChangingInputsOptions<Deps, Inputs, Instance>,
): UseLogicResult<Instance>
export function useNativeLogic<Instance extends OwnedLogic<object>>(
    options: AnyUseLogicOptions<Instance>,
): UseLogicResult<Instance> {
    const { LogicClass, deps, onError } = options
    // Held in state, not useMemo, so the inputs can be read without being a
    // dependency. Only a new class or changed deps values create a new instance.
    const [owned, setOwned] = useState(() => createLogic(options))
    const logger = useNativeLogicLogger()
    let logic = owned.logic
    if (owned.LogicClass !== LogicClass || !sameDeps(owned.deps, deps)) {
        let next = createLogic(options)
        if (__DEV__ && owned.LogicClass === LogicClass) {
            next = { ...next, rebuilds: trackRebuild(owned, next, logger) }
        }
        logic = next.logic
        setOwned(next)
    }
    const ownersRef = useRef(new WeakMap<object, LogicOwner>())

    const subscribe = useCallback(
        (listener: () => void) => logic.subscribe(listener),
        [logic],
    )
    const getSnapshot = useCallback(
        () => logic.state as Instance['state'],
        [logic],
    )
    const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

    const hasInputs = 'inputs' in options
    const inputs = hasInputs ? options.inputs : undefined
    // Effect: the Logic's inputs. No dependency list: the inputs of every commit reach the Logic before paint.
    useLayoutEffect(() => {
        if (hasInputs) {
            ;(logic as Instance & InputsReceiver<unknown>).receiveInputs(inputs)
        }
    })

    // Effect: the Logic's lifetime, initialized on mount and cleaned up once nothing uses it.
    useEffect(() => {
        const owners = ownersRef.current
        let owner = owners.get(logic)
        if (!owner) {
            owner = {
                activeEffects: 0,
                errorHandler: onError,
                logger,
                initializationAttempted: false,
                reportedErrors: new WeakSet<object>(),
            }
            owners.set(logic, owner)
        }
        owner.activeEffects += 1
        owner.errorHandler = onError
        owner.logger = logger

        if (!owner.initializationAttempted) {
            owner.initializationAttempted = true
            try {
                owner.initialization = logic.initialize()
                void owner.initialization.catch((error: unknown) => {
                    // Unmounting before initialization finishes is expected.
                    if (!(error instanceof InitializationCancelledError)) {
                        reportError(error, owner)
                    }
                })
            } catch (error) {
                reportError(error, owner)
            }
        }

        return () => {
            owner.activeEffects -= 1
            queueMicrotask(() => {
                if (owner.activeEffects !== 0) {
                    return
                }

                owners.delete(logic)
                try {
                    void logic.cleanup().catch((error: unknown) => {
                        reportError(error, owner)
                    })
                } catch (error) {
                    reportError(error, owner)
                }
            })
        }
    }, [logic, onError, logger])

    return { logic, state }
}

/** Observe a Logic instance owned by another component or provider. */
export function useNativeLogicInstance<State extends object>(
    logic: LogicStateStore<State>,
): Readonly<State> {
    const subscribe = useCallback(
        (listener: () => void) => logic.subscribe(listener),
        [logic],
    )
    const getSnapshot = useCallback(() => logic.state, [logic])

    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Observe one value of a Logic's state; the component rerenders only when that
 * value changes. `select` must return a value the state already holds, such as a
 * field. A new object or array on each call breaks React's snapshot contract.
 */
export function useNativeLogicValue<State extends object, Value>(
    logic: LogicStateStore<State>,
    select: (state: Readonly<State>) => Value,
): Value {
    const subscribe = useCallback(
        (listener: () => void) => logic.subscribe(listener),
        [logic],
    )
    const getSnapshot = useCallback(() => select(logic.state), [logic, select])

    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
