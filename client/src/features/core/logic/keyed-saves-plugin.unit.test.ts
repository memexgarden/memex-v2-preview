import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { KeyedSavesPlugin, PAGE_SAVE_SKIPPED } from "./keyed-saves-plugin.js";

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function setupPlugin() {
  const saves = new KeyedSavesPlugin();
  await saves.initialize();
  return saves;
}

describe("KeyedSavesPlugin", () => {
  it("keeps tagged field messages local and reports only the original defect", async () => {
    const logger = new MemoryLoggerService();
    const saves = new KeyedSavesPlugin({ services: { logger } });
    const invalid = {
      _tag: "Invalid",
      message: "Check the fields",
      issues: [{ path: "title", message: "Give a title" }],
    };
    const defect = Object.assign(new Error("Internal detail"), {
      issues: invalid.issues,
    });
    const first = saves.save("a", () => Effect.fail(invalid));
    const second = saves.save("b", () => Effect.die(defect));
    expect(await Promise.all([first, second])).toEqual([false, false]);
    expect(saves.state.errorsByKey).toEqual({
      a: invalid.message,
      b: "An unexpected error occurred",
    });
    expect(saves.state.fieldErrorsByKey).toEqual({
      a: { title: "Give a title" },
    });
    expect(logger.entries).toHaveLength(1);
    expect(logger.entries[0]?.fields?.error).toBe(defect);
    const before = saves.state;
    expect(await saves.save("a", () => Effect.interrupt)).toBe(false);
    expect(saves.state).toEqual(before);
    expect(logger.entries).toHaveLength(1);
  });

  it("drains queued item and page Effects after cleanup", async () => {
    const saves = await setupPlugin();
    const gate = deferred();
    const order: string[] = [];
    const record = (step: string) =>
      Effect.sync(() => {
        order.push(step);
      });
    const first = saves.save("a", () => Effect.promise(() => gate.promise));
    const next = saves.save("a", () => record("second"));
    const page = saves.savePage(() => record("page"));
    const later = saves.save("b", () => record("later"));
    await saves.cleanup();
    gate.resolve();
    expect(await Promise.all([first, next, page, later])).toEqual([
      true,
      true,
      undefined,
      true,
    ]);
    expect(order).toEqual(["second", "page", "later"]);
    await saves.initialize();
    expect(saves.state.pendingByKey).toEqual({});
  });

  it("starts a save in the call, also while a save of another key runs", async () => {
    const saves = await setupPlugin();
    const first = deferred();
    const started: string[] = [];

    const firstP = saves.save("a", () => {
      started.push("a");
      return first.promise;
    });
    const secondP = saves.save("b", async () => {
      started.push("b");
    });

    expect(started).toEqual(["a", "b"]);
    expect(await secondP).toBe(true);
    expect(saves.state.pendingByKey).toEqual({ a: 1 });
    first.resolve();
    expect(await firstP).toBe(true);
    expect(saves.state.pendingByKey).toEqual({});
  });

  it("runs the saves of one key in the order of the calls", async () => {
    const saves = await setupPlugin();
    const edit = deferred();
    const order: string[] = [];

    const editP = saves.save("a", async () => {
      order.push("edit starts");
      await edit.promise;
      order.push("edit ends");
    });
    const approveP = saves.save("a", async () => {
      order.push("approve");
    });

    expect(saves.state.pendingByKey).toEqual({ a: 2 });
    edit.resolve();
    expect(await Promise.all([editP, approveP])).toEqual([true, true]);
    expect(order).toEqual(["edit starts", "edit ends", "approve"]);
  });

  it("skips the waiting saves of a key after a failure, and keeps the error under the key", async () => {
    const saves = await setupPlugin();
    const edit = deferred();
    let approved = false;

    const editP = saves.save("a", () => edit.promise);
    const approveP = saves.save("a", async () => {
      approved = true;
    });
    const otherP = saves.save("b", async () => {});
    edit.reject(
      Object.assign(new Error("Check the fields"), {
        issues: [{ path: "title", message: "Give a title" }],
      }),
    );

    expect(await Promise.all([editP, approveP, otherP])).toEqual([
      false,
      false,
      true,
    ]);
    expect(approved).toBe(false);
    expect(saves.state.errorsByKey).toEqual({ a: "Check the fields" });
    expect(saves.state.fieldErrorsByKey).toEqual({
      a: { title: "Give a title" },
    });
    expect(saves.state.pendingByKey).toEqual({});

    const retry = deferred();
    const retryP = saves.save("a", () => retry.promise);
    expect(saves.state.errorsByKey).toEqual({});
    expect(saves.state.fieldErrorsByKey).toEqual({});
    retry.resolve();
    expect(await retryP).toBe(true);
  });

  it("runs a page save after the item saves, and the later item saves after it", async () => {
    const saves = await setupPlugin();
    const item = deferred();
    const page = deferred();
    const order: string[] = [];

    const itemP = saves.save("a", async () => {
      await item.promise;
      order.push("item");
    });
    const pageP = saves.savePage(async () => {
      order.push("page starts");
      await page.promise;
      order.push("page ends");
    });
    const laterP = saves.save("b", async () => {
      order.push("later item");
    });

    item.resolve();
    await itemP;
    page.resolve();
    await Promise.all([pageP, laterP]);
    expect(order).toEqual(["item", "page starts", "page ends", "later item"]);
  });

  it("does not run a page save when an item save that it waits for fails", async () => {
    const saves = await setupPlugin();
    const item = deferred();
    let pageRan = false;

    void saves.save("a", () => item.promise);
    const pageP = saves.savePage(async () => {
      pageRan = true;
    });
    item.reject(new Error("No connection"));

    await expect(pageP).rejects.toThrow(PAGE_SAVE_SKIPPED);
    expect(pageRan).toBe(false);
    expect(saves.state.errorsByKey).toEqual({ a: "No connection" });
  });

  it("shows the saves that ended while the owner was closed after a restart", async () => {
    const saves = await setupPlugin();
    const kept = deferred();
    const failed = deferred();

    const keptP = saves.save("a", () => kept.promise);
    const failedP = saves.save("b", () => failed.promise);
    await saves.cleanup();
    kept.resolve();
    failed.reject(new Error("No connection"));
    await Promise.all([keptP, failedP]);
    // `setState` did nothing while the owner was closed.
    expect(saves.state.pendingByKey).toEqual({ a: 1, b: 1 });

    await saves.initialize();

    expect(saves.state.pendingByKey).toEqual({});
    expect(saves.state.errorsByKey).toEqual({ b: "No connection" });
  });
});
