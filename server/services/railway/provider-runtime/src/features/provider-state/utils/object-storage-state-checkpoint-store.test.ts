import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ObjectStorageService } from "@app/common/features/object-storage/services/object-storage-service";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { ObjectStorageNativeStateCheckpointStore } from "./object-storage-state-checkpoint-store";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "memex-checkpoint-"));
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(root, { recursive: true, force: true });
});

const openStore = (fetch: typeof globalThis.fetch) =>
  new ObjectStorageNativeStateCheckpointStore(
    (signal) =>
      new ObjectStorageService({
        fetch: (input, init) => fetch(input, { ...init, signal }),
        publicOrigin: "http://storage.test",
        serviceKey: "key",
      }),
    new RuntimeEncryption("checkpoint-store-test"),
  );

describe("ObjectStorageNativeStateCheckpointStore", () => {
  it("restores the files that it saved, except the excluded ones", async () => {
    const objects = new Map<string, string>();
    const store = openStore(async (url, init) => {
      if (init?.method === "POST") {
        objects.set(String(url), String(init.body));
        return Response.json({});
      }
      return new Response(objects.get(String(url)));
    });
    await writeFile(join(root, "session.json"), "state");
    await writeFile(join(root, "auth.json"), "secret");
    const checkpoint = await runRuntimeEffect(
      store.capture({
        sessionId: "session",
        source: root,
        nextGeneration: 1,
        excludeRootFiles: ["auth.json"],
      }),
    );
    expect([...objects.values()].join()).not.toContain("state");

    const restored = join(root, "restored");
    await runRuntimeEffect(store.restore(checkpoint, restored));
    expect(await readFile(join(restored, "session.json"), "utf8")).toBe(
      "state",
    );
    await expect(readFile(join(restored, "auth.json"))).rejects.toThrow(
      "ENOENT",
    );
  });

  it.each(["restore", "capture"] as const)(
    "ends a %s that gets no answer",
    async (operation) => {
      const requested = Promise.withResolvers<void>();
      const store = openStore(() => {
        requested.resolve();
        return new Promise(() => {});
      });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const ended = runRuntimeEffect<unknown, unknown>(
        operation === "restore"
          ? store.restore({ objectPath: "saved/1", generation: 1 }, root)
          : store.capture({
              sessionId: "session",
              source: root,
              nextGeneration: 1,
            }),
      ).then(
        () => "succeeded",
        (error: Error) => error.message,
      );
      await requested.promise;
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(await ended).toBe("The transfer of the saved state took too long");
    },
  );
});
