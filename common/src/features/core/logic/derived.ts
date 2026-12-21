import type { Unsubscribe } from "../events/event-emitter.js";

/**
 * One cached value that a pure calculation makes from the current values of
 * its sources. React reads it with `useLogicState`, and other code reads it
 * with the same two methods.
 */
export interface Derived<Value> {
  /** Calculates again only when the value of a source is a different value. */
  read(): Value;
  /** The listener runs when the result changes by `equals`. */
  subscribe(listener: () => void): Unsubscribe;
}

/** A Logic, a LogicPlugin, a global reader, or another derived value. */
export type DerivedSource =
  | { readonly state: object; subscribe(listener: () => void): Unsubscribe }
  | Derived<unknown>;

type SourceValue<Source> = Source extends { readonly state: infer State }
  ? State
  : Source extends Derived<infer Value>
    ? Value
    : never;

type SourceValues<Sources extends readonly DerivedSource[]> = {
  [Index in keyof Sources]: SourceValue<Sources[Index]>;
};

export interface DerivedOptions<
  Sources extends readonly DerivedSource[],
  Value,
> {
  sources: readonly [...Sources];
  /**
   * Gets the value of each source, in the order of `sources`. It must read
   * nothing else, because only a change of a source calculates again.
   */
  compute: (...values: SourceValues<Sources>) => Value;
  /** When it returns true, `read()` keeps the earlier result. */
  equals?: (previous: Value, next: Value) => boolean;
}

// A failed calculation is a published value that no result is the same as.
const failed = Symbol("failed");
const unpublished = Symbol("unpublished");

function sourceValue(source: DerivedSource): unknown {
  return "state" in source ? source.state : source.read();
}

/**
 * Subscribes to the sources only while it has a subscriber, so a definition
 * in a constructor or a field starts nothing. Each read compares the values
 * of the sources, so a read is current also without a subscription.
 */
export function derived<const Sources extends readonly DerivedSource[], Value>(
  options: DerivedOptions<Sources, Value>,
): Derived<Value> {
  const { sources, compute, equals = Object.is } = options;
  let cached: { inputs: unknown[]; value: Value } | undefined;
  let published: Value | typeof failed | typeof unpublished = unpublished;
  let releases: Unsubscribe[] = [];
  const listeners = new Set<() => void>();

  function read(): Value {
    const inputs = sources.map(sourceValue);
    const previous = cached;
    if (previous && inputs.every((v, i) => Object.is(v, previous.inputs[i]))) {
      return previous.value;
    }
    const next = compute(...(inputs as unknown as SourceValues<Sources>));
    const value =
      previous && equals(previous.value, next) ? previous.value : next;
    cached = { inputs, value };
    return value;
  }

  // The error goes to the readers, not to the `setState` of the source.
  function readForListeners(): Value | typeof failed {
    try {
      return read();
    } catch {
      return failed;
    }
  }

  function update(): void {
    const next = readForListeners();
    if (Object.is(next, published)) {
      return;
    }
    published = next;
    for (const listener of Array.from(listeners)) {
      listener();
    }
  }

  function subscribe(listener: () => void): Unsubscribe {
    // A new function for each subscription: a listener that subscribes two
    // times gets two calls, and one unsubscribe removes only its own.
    const entry = () => listener();
    listeners.add(entry);
    if (listeners.size === 1) {
      published = readForListeners();
      // A new function for each source subscription. A Logic cleanup removes
      // the listeners from before it started, by identity, so the same
      // function from a later subscription would go also.
      releases = sources.map((source) => source.subscribe(() => update()));
    }
    let subscribed = true;
    return () => {
      if (!subscribed) {
        return;
      }
      subscribed = false;
      listeners.delete(entry);
      if (listeners.size === 0) {
        const current = releases;
        releases = [];
        published = unpublished;
        for (const release of current) {
          release();
        }
      }
    };
  }

  return Object.freeze({ read, subscribe });
}
