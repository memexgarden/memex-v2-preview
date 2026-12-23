import { getEventListeners } from "node:events";
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import type { RuntimeProcessExit } from "../../provider-execution/types";
import { discoverWithProcess } from "./model-discovery-process";
import { ScriptedProcessExecutor } from "./test-scripted-process";

afterEach(() => {
  vi.useRealTimers();
});

it("waits for exit after a read failure and preserves the read error", async () => {
  vi.useFakeTimers();
  const processes = new ScriptedProcessExecutor({});
  const exit = Promise.withResolvers<RuntimeProcessExit>();
  const controller = new AbortController();
  const failure = new Error("Read failed");
  const settled = vi.fn();
  const work = discoverWithProcess({
    processes: {
      async start(spec) {
        const handle = await processes.start(spec);
        return { ...handle, wait: () => exit.promise };
      },
    },
    spec: { command: "codex", args: [], cwd: process.cwd(), env: {} },
    read: () => Effect.fail(failure),
  });
  const result = runRuntimeEffect(work, { signal: controller.signal }).finally(
    settled,
  );
  await vi.advanceTimersByTimeAsync(20_001);
  expect(processes.running).toBe(0);
  expect(settled).not.toHaveBeenCalled();
  exit.reject(new Error("Exit failed"));
  await expect(result).rejects.toBe(failure);
  expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  expect(vi.getTimerCount()).toBe(0);
});
