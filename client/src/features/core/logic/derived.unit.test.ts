import { describe, expect, it } from "vitest";
import { derived } from "@app/common/features/core/logic/derived";
import { Logic } from "@app/common/features/core/logic/logic";

class CountLogic extends Logic<null, { count: number; label: string }> {
  constructor(count = 0) {
    super({ deps: null, initialState: { count, label: "" } });
  }

  update(patch: { count?: number; label?: string }) {
    this.setState(patch);
  }
}

function setup() {
  const left = new CountLogic(1);
  const right = new CountLogic(2);
  const calls = { sum: 0, parity: 0 };
  const sum = derived({
    sources: [left, right],
    compute: (a, b) => {
      calls.sum++;
      return a.count + b.count;
    },
  });
  const parity = derived({
    sources: [sum, right],
    compute: (total, b) => {
      calls.parity++;
      return { even: total % 2 === 0, label: b.label };
    },
    equals: (previous, next) =>
      previous.even === next.even && previous.label === next.label,
  });
  return { left, right, sum, parity, calls };
}

function listen(value: { subscribe(listener: () => void): () => void }) {
  const record = { calls: 0, unsubscribe: () => undefined as void };
  record.unsubscribe = value.subscribe(() => record.calls++);
  return record;
}

describe("derived", () => {
  it("reads current values without a subscription, and calculates once for one set of source values", () => {
    const { left, sum, calls } = setup();
    expect(calls.sum).toBe(0);

    expect(sum.read()).toBe(3);
    expect(sum.read()).toBe(3);
    expect(calls.sum).toBe(1);

    left.update({ count: 5 });
    expect(sum.read()).toBe(7);
    expect(calls.sum).toBe(2);
  });

  it("calls the listeners only when the result changes", () => {
    const { left, right, sum, calls } = setup();
    const first = listen(sum);
    const second = listen(sum);
    expect(calls.sum).toBe(1);

    left.update({ label: "new" });
    expect(first.calls).toBe(0);
    expect(second.calls).toBe(0);
    expect(calls.sum).toBe(2);

    right.update({ count: 4 });
    expect(sum.read()).toBe(5);
    expect(first.calls).toBe(1);
    expect(second.calls).toBe(1);
    expect(calls.sum).toBe(3);
  });

  it("keeps an equal result, and calls the listener one time when two paths reach it", () => {
    const { left, right, parity } = setup();
    const before = parity.read();
    const listener = listen(parity);

    left.update({ count: 3 });
    expect(parity.read()).toBe(before);
    expect(listener.calls).toBe(0);

    // `right` reaches `parity` directly and through `sum`.
    right.update({ count: 3 });
    expect(parity.read()).toEqual({ even: true, label: "" });
    expect(listener.calls).toBe(1);

    right.update({ label: "new" });
    expect(parity.read()).toEqual({ even: true, label: "new" });
    expect(listener.calls).toBe(2);
  });

  it("stops the source subscriptions after the last unsubscribe, and is current after a new subscribe", () => {
    const { left, sum, calls } = setup();
    const first = listen(sum);
    const second = listen(sum);
    first.unsubscribe();
    first.unsubscribe();
    left.update({ count: 2 });
    expect(second.calls).toBe(1);

    second.unsubscribe();
    left.update({ count: 3 });
    left.update({ count: 4 });
    expect(second.calls).toBe(1);
    expect(calls.sum).toBe(2);

    const third = listen(sum);
    expect(sum.read()).toBe(6);
    left.update({ count: 5 });
    expect(third.calls).toBe(1);
    expect(sum.read()).toBe(7);
  });

  it("keeps a subscription that starts again during the cleanup of a source", async () => {
    const { left, sum } = setup();
    await left.initialize();
    const first = listen(sum);
    const cleanup = left.cleanup();
    // React's Strict Mode and a shown Activity subscribe again at once.
    first.unsubscribe();
    const second = listen(sum);
    await cleanup;
    await left.initialize();

    left.update({ count: 4 });
    expect(second.calls).toBe(1);
    expect(sum.read()).toBe(6);
  });

  it("gives a failed calculation to the reader, not to the write of the source", () => {
    const source = new CountLogic();
    const value = derived({
      sources: [source],
      compute: ({ count }) => {
        if (count < 0) {
          throw new Error("Negative count");
        }
        return count;
      },
    });
    const listener = listen(value);

    expect(() => source.update({ count: -1 })).not.toThrow();
    expect(listener.calls).toBe(1);
    expect(() => value.read()).toThrow("Negative count");

    source.update({ count: 2 });
    expect(listener.calls).toBe(2);
    expect(value.read()).toBe(2);
  });
});
