import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  ObsidianResourceScope,
  runObsidianEffect,
} from "./obsidian-resource-scope";
import { createDeferred } from "./test-obsidian-app";

describe("ObsidianResourceScope", () => {
  it("runs cleanups synchronously on closeSync and close while waiting for accepted writes", async () => {
    const resourceScope = new ObsidianResourceScope();
    const scope = resourceScope.open();
    const writeGate = createDeferred<void>();
    let cleaned = false;
    let writeFinished = false;

    resourceScope.addCleanup(scope, () => {
      cleaned = true;
    });
    void resourceScope.fork(
      scope,
      Effect.uninterruptible(
        Effect.promise(async () => {
          await writeGate.promise;
          writeFinished = true;
        }),
      ),
    );

    const closed = resourceScope.close();
    expect(cleaned).toBe(true);
    expect(resourceScope.isOpen).toBe(false);
    expect(writeFinished).toBe(false);

    writeGate.resolve();
    await closed;
    expect(writeFinished).toBe(true);

    const syncScope = resourceScope.open();
    let syncCleaned = false;
    resourceScope.addCleanup(syncScope, () => {
      syncCleaned = true;
    });
    resourceScope.closeSync();
    expect(syncCleaned).toBe(true);
    expect(resourceScope.isOpen).toBe(false);
  });

  it("cancels runScoped on close and reports rejections promptly", async () => {
    const resourceScope = new ObsidianResourceScope();
    const scope = resourceScope.open();
    const gate = createDeferred<string>();

    const pending = resourceScope.runScoped(
      scope,
      Effect.promise(() => gate.promise),
    );
    await resourceScope.close();
    expect(await pending).toBeUndefined();

    const errorScope = resourceScope.open();
    const failure = new Error("scoped failure");
    await expect(
      resourceScope.runScoped(errorScope, Effect.fail(failure)),
    ).rejects.toBe(failure);

    const boundaryFailure = new Error("boundary failure");
    await expect(runObsidianEffect(Effect.fail(boundaryFailure))).rejects.toBe(
      boundaryFailure,
    );
  });
});
