import { describe, expect, it } from "vitest";
import { resolvablePromise } from "./resolvable";
import { TaskQueue } from "./tasks";

describe("TaskQueue", () => {
  it("defers the first task and drains accepted work in order after failure", async () => {
    const queue = new TaskQueue();
    const pending = resolvablePromise();
    const order: number[] = [];
    const first = queue.run(() => {
      order.push(1);
      return pending;
    });
    const second = queue.run(async () => order.push(2));
    const third = queue.run(async () => order.push(3));

    expect(order).toEqual([]);
    await Promise.resolve();
    expect(order).toEqual([1]);

    const error = new Error();
    pending.reject(error);
    await expect(first).rejects.toBe(error);
    const fourth = queue.run(async () => order.push(4));
    await expect(Promise.all([second, third, fourth])).resolves.toEqual([
      2, 3, 4,
    ]);
    expect(order).toEqual([1, 2, 3, 4]);
  });

  it("keeps queues independent and releases the slot on a synchronous throw", async () => {
    const queue = new TaskQueue();
    const pending = resolvablePromise();
    const active = queue.run(() => pending);
    const error = new Error();
    const failed = queue.run(() => {
      throw error;
    });
    const next = queue.run(async () => queue);
    const independent = new TaskQueue();
    await expect(independent.run(async () => independent)).resolves.toBe(
      independent,
    );
    pending.resolve();
    await active;
    await expect(failed).rejects.toBe(error);
    await expect(next).resolves.toBe(queue);
  });
});
