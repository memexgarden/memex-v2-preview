import { describe, expect, it, vi } from "vitest";
import { memoizeAsyncFactory } from "./lazy";

describe("memoizeAsyncFactory", () => {
  it("creates one service for calls at the same time and later calls", async () => {
    const factory = vi.fn(async () => ({}));
    const get = memoizeAsyncFactory(factory);

    const [first, second] = await Promise.all([get(), get()]);

    expect(second).toBe(first);
    expect(await get()).toBe(first);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("creates the service again after a failure", async () => {
    const failure = new Error("import failed");
    const service = {};
    const factory = vi
      .fn<() => Promise<object>>()
      .mockRejectedValueOnce(failure)
      .mockResolvedValue(service);
    const get = memoizeAsyncFactory(factory);

    await expect(get()).rejects.toBe(failure);
    expect(await get()).toBe(service);
  });
});
