import {
  useCallback,
  useLayoutEffect,
  useRef,
  // oxlint-disable-next-line stack/no-component-state -- This state holds the record of the fields that the component read, not UI state.
  useState,
  useSyncExternalStore,
} from "react";
import type { LogicSelection } from "./logic.js";
import type { Derived } from "./derived.js";
import { createProxy, getUntracked, isChanged, trackMemo } from "proxy-compare";
import type { Unsubscribe } from "../events/event-emitter.js";

// Browsers, Node and React Native all provide it. `common` leaves the DOM
// library out, so name the one global that this hook needs.
declare function queueMicrotask(callback: () => void): void;

export interface LogicStateStore<State extends object> {
  readonly state: Readonly<State>;
  subscribe(listener: () => void): Unsubscribe;
}

// `createProxy` checks each key of an object for a property that a proxy
// cannot give, and without this it checks again on each read. All hooks
// share the result, so a map with 2,000 keys is checked once, not once for
// each read of each component.
const checkedObjects = new WeakMap<object, unknown>();

/**
 * The reads of the renders of one state. `proxy-compare` writes each read
 * here. Until the commit, a read can start the record of an object. After
 * it, a read from a handler, an effect or a Logic that got part of the state
 * can only add a field to an object that render read into. Without that
 * limit, a map that render only passed on, such as one in the `inputs` of a
 * Logic, would get a record when the Logic reads one entry. The component
 * would then compare the map by that entry, and miss a new entry.
 *
 * The record of the state itself can start at any time. Without it the
 * component renders again for no write, so a record can only add writes that
 * render it again. React Compiler can keep this object for a later render of
 * the same state, such as one that shows a field for the first time.
 */
class RenderReads {
  private open = true;

  constructor(
    private readonly reads: WeakMap<object, unknown>,
    readonly state: object,
  ) {}

  get(key: object): unknown {
    return this.reads.get(key);
  }

  set(key: object, value: unknown): this {
    if (this.open || key === this.state) {
      this.reads.set(key, value);
    }
    return this;
  }

  // `proxy-compare` deletes a record to compare the object by identity, which
  // only makes the component follow more.
  delete(key: object): boolean {
    return this.reads.delete(key);
  }

  close(): void {
    this.open = false;
  }
}

function readChanged(
  rendered: object | null,
  next: object,
  reads: WeakMap<object, unknown>,
): boolean {
  if (rendered === null) {
    return true;
  }
  // Without a read, `isChanged` compares the two states by identity, and each
  // write would render a component that shows no field.
  return reads.has(rendered) && isChanged(rendered, next, reads, new WeakMap());
}

// A selector can return a state object inside a new array or record. If a
// proxy reaches a reader, its later reads can narrow the selector's inputs
// to the fields that reader shows. Follow each returned object by identity.
function selectionValue<Value>(
  value: Value,
  seen?: WeakMap<object, object>,
): Value {
  if (value === null || typeof value !== "object") {
    return value;
  }
  const original = getUntracked(value);
  if (original !== null) {
    trackMemo(value);
    return original;
  }
  const prototype = Object.getPrototypeOf(value);
  if (
    !Array.isArray(value) &&
    prototype !== Object.prototype &&
    prototype !== null
  ) {
    return value;
  }
  const copies = seen ?? new WeakMap<object, object>();
  const existing = copies.get(value);
  if (existing) {
    return existing as Value;
  }
  // The selector can return frozen data. Copy descriptors without writing
  // to the result or running its getters.
  const copy = Array.isArray(value) ? [] : Object.create(prototype);
  copies.set(value, copy);
  let changed = false;
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if ("value" in descriptor) {
      const field = selectionValue(descriptor.value, copies);
      changed ||= !Object.is(field, descriptor.value);
      descriptor.value = field;
    }
    Object.defineProperty(copy, key, descriptor);
  }
  if (!changed) {
    copies.set(value, value);
    return value;
  }
  if (!Object.isExtensible(value)) {
    Object.preventExtensions(copy);
  }
  return copy;
}

interface SelectionStore<Value> {
  snapshot(): Value;
  subscribe(listener: () => void): Unsubscribe;
}

// One store per definition (or key in a definition). The weak owner belongs
// to the Logic instance, so different instances never share their caches.
const selections = new WeakMap<
  object,
  Map<PropertyKey | undefined, SelectionStore<unknown>>
>();

function selectionStore<Value>(
  selection: LogicSelection<Value>,
): SelectionStore<Value> {
  const { source, track, equals = Object.is, key } = selection;
  const owner = selection.family ?? selection;
  let entries = selections.get(owner);
  if (!entries) {
    entries = new Map();
    selections.set(owner, entries);
  }
  // Each family has one output type, erased only at the shared map boundary.
  const active = entries as Map<typeof key, SelectionStore<Value>>;
  const existing = active.get(key);
  if (existing) {
    return existing;
  }

  let cached:
    | {
        state: object;
        reads?: WeakMap<object, unknown> | undefined;
        inputs?: unknown[] | undefined;
        value: Value;
      }
    | undefined;
  // Snapshot reads can precede this store's turn in the source listener list.
  // Compare with the last notification, independently of those reads.
  let published: Value | undefined;
  let release: Unsubscribe | undefined;
  const listeners = new Set<() => void>();

  function snapshot(): Value {
    const state = source.state;
    if (cached?.state === state) {
      return cached.value;
    }
    if (
      cached?.reads &&
      !isChanged(cached.state, state, cached.reads, new WeakMap())
    ) {
      return cached.value;
    }
    let inputs: unknown[] | undefined;
    let reads: WeakMap<object, unknown> | undefined;
    let next: Value;
    if ("inputs" in selection) {
      inputs = selection.inputs();
      const previous = cached?.inputs;
      // The input count is fixed by this definition, including for keyed reads.
      if (
        cached &&
        previous &&
        inputs.every((v, i) => Object.is(v, previous[i]))
      ) {
        cached.state = state;
        return cached.value;
      }
      next = selection.project(...inputs);
    } else {
      const affected = track ? new WeakMap<object, unknown>() : undefined;
      reads = affected;
      const result = selection.compute(
        affected
          ? (input) =>
              createProxy(input, affected, new WeakMap(), checkedObjects)
          : undefined,
      );
      next = affected ? selectionValue(result) : result;
    }
    const value = cached && equals(cached.value, next) ? cached.value : next;
    cached = { state, reads, inputs, value };
    return value;
  }

  function update() {
    const next = snapshot();
    if (!Object.is(published, next)) {
      published = next;
      for (const listener of Array.from(listeners)) {
        listener();
      }
    }
  }

  const store: SelectionStore<Value> = {
    snapshot() {
      const shared = active.get(key);
      return shared && shared !== store ? shared.snapshot() : snapshot();
    },
    subscribe(listener) {
      const shared = active.get(key);
      if (shared && shared !== store) {
        return shared.subscribe(listener);
      }
      listeners.add(listener);
      if (!release) {
        active.set(key, store);
        published = snapshot();
        release = source.subscribe(update);
      }
      return () => {
        if (listeners.delete(listener) && !listeners.size) {
          release?.();
          release = undefined;
          active.delete(key);
          cached = undefined;
          published = undefined;
        }
      };
    },
  };
  // Siblings in one render share even their initial calculation. If React
  // abandons that render, do not retain an unmounted key. A delayed commit
  // joins whichever store became active in the meantime.
  active.set(key, store);
  queueMicrotask(() => {
    if (!release && active.get(key) === store) {
      active.delete(key);
    }
  });
  return store;
}

/**
 * Observe the fields of a Logic's state that the component reads. The
 * component renders again only when one of those fields changes. The state
 * that it returns records each read during render, to any depth, so no code
 * names the fields a second time.
 *
 * The record lasts as long as the component, and a read stays in it while the
 * object that it was read from stays in the state. So a read in a part of the
 * render that React Compiler skips later is still in the record. The Logic
 * must keep the objects of the state that did not change, as `setState` does
 * for each field that it does not get.
 */
export function useLogicState<State extends object>(
  logic: LogicStateStore<State>,
): Readonly<State>;
export function useLogicState<Value>(selection: LogicSelection<Value>): Value;
export function useLogicState<Value>(value: Derived<Value>): Value;
export function useLogicState<State extends object, Value>(
  input: LogicStateStore<State> | LogicSelection<Value> | Derived<Value>,
): object | Value {
  const logic =
    "state" in input ? input : "source" in input ? input.source : null;
  // A derived value keeps its own cache and its own subscriptions.
  const selected =
    "state" in input
      ? null
      : "source" in input
        ? selectionStore(input)
        : { snapshot: input.read, subscribe: input.subscribe };
  const [record] = useState(() => ({
    reads: new WeakMap<object, unknown>(),
    proxies: new WeakMap<object, unknown>(),
  }));
  const renderedRef = useRef<object | null>(null);
  const snapshotRef = useRef<object | null>(null);

  const subscribe = useCallback(
    (listener: () => void) =>
      logic
        ? logic.subscribe(() => {
            if (readChanged(renderedRef.current, logic.state, record.reads)) {
              listener();
            }
          })
        : () => undefined,
    [logic, record],
  );
  // Render reads the current state, so a field that it reads for the first
  // time shows its current value. Nothing in this hook keeps a value across
  // renders, so React Compiler cannot keep an old state here.
  // oxlint-disable-next-line stack/logic-render-reads -- This hook is the reader that the rule points to.
  const state = selected ? null : logic?.state;
  // The snapshot only decides when the component renders. While no field
  // that render read has changed, it stays the snapshot of the last commit,
  // so React's check after a commit, which finds writes made during the
  // commit (such as one from a child's effect), renders nothing for a field
  // the component does not show. It is a new function for each new state,
  // so React runs that check after each commit that renders one: a write
  // during the commit to a field that the render read for the first time
  // then renders again.
  const stateSnapshot = useCallback(() => {
    const current = logic?.state ?? null;
    const rendered = renderedRef.current ?? state ?? current;
    return rendered && current && !readChanged(rendered, current, record.reads)
      ? (snapshotRef.current ?? rendered)
      : current;
  }, [logic, record, state]);
  const getSnapshot = selected?.snapshot ?? stateSnapshot;
  const snapshot = useSyncExternalStore<object | Value | null>(
    selected?.subscribe ?? subscribe,
    getSnapshot,
    getSnapshot,
  );
  // One for each state. When React Compiler keeps a render of the same state,
  // its reads after the commit can only add fields, as above.
  const renderReads = state && new RenderReads(record.reads, state);

  // Effect: keeps the state of the last commit, which the subscription
  // compares each later state of the Logic with, and the snapshot that React
  // compares after the commit, and closes the record of its render.
  useLayoutEffect(() => {
    if (!state || !renderReads) {
      renderedRef.current = null;
      snapshotRef.current = null;
      return;
    }
    renderedRef.current = state;
    snapshotRef.current = snapshot as object;
    renderReads.close();
  });

  if (!state || !renderReads) {
    // Only the state snapshot can be null, and it needs a Logic.
    return snapshot as object | Value;
  }
  return createProxy(
    state,
    renderReads as unknown as WeakMap<object, unknown>,
    record.proxies,
    checkedObjects,
  );
}
