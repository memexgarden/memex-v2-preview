import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import {
  ALL_SOCKET_SLEEP_SERVICES,
  LOCAL_DEFAULT_IDLE_SLEEP_MINUTES,
  LOCAL_DEFAULT_REALTIME_IDLE_SLEEP_MINUTES,
  resolveIdleSleepMinutes,
  resolveServiceIdleSleepMinutes,
  shouldWatchLocalRuntime,
} from "../server/launcher/socket-sleep.mjs";
import { applyPerformanceSettings } from "../server/launcher/performance.mjs";

test("local mode enables idle sleep by default while self-hosted and railway stay off", () => {
  const localConfig = { mode: "local", env: {} };
  assert.equal(
    resolveIdleSleepMinutes(localConfig),
    LOCAL_DEFAULT_IDLE_SLEEP_MINUTES,
  );
  assert.equal(
    resolveServiceIdleSleepMinutes("realtime", localConfig),
    LOCAL_DEFAULT_REALTIME_IDLE_SLEEP_MINUTES,
  );
  for (const service of ALL_SOCKET_SLEEP_SERVICES) {
    if (service === "realtime") continue;
    assert.equal(
      resolveServiceIdleSleepMinutes(service, localConfig),
      LOCAL_DEFAULT_IDLE_SLEEP_MINUTES,
    );
  }

  const selfHostedConfig = { mode: "self-hosted", env: {} };
  assert.equal(resolveIdleSleepMinutes(selfHostedConfig), 0);
  for (const service of ALL_SOCKET_SLEEP_SERVICES) {
    assert.equal(resolveServiceIdleSleepMinutes(service, selfHostedConfig), 0);
  }

  const railwayConfig = {
    mode: "railway",
    env: {
      MEMEX_IDLE_SLEEP_MINUTES: "5",
      MEMEX_REALTIME_IDLE_SLEEP_MINUTES: "1",
    },
  };
  assert.equal(resolveIdleSleepMinutes(railwayConfig), 0);
  for (const service of ALL_SOCKET_SLEEP_SERVICES) {
    assert.equal(resolveServiceIdleSleepMinutes(service, railwayConfig), 0);
  }
});

test("explicit user idle sleep values win over local defaults", () => {
  const disabledLocal = {
    mode: "local",
    env: { MEMEX_IDLE_SLEEP_MINUTES: "0" },
  };
  assert.equal(resolveIdleSleepMinutes(disabledLocal), 0);
  assert.equal(resolveServiceIdleSleepMinutes("qdrant", disabledLocal), 0);
  assert.equal(resolveServiceIdleSleepMinutes("realtime", disabledLocal), 0);

  const customLocal = {
    mode: "local",
    env: { MEMEX_IDLE_SLEEP_MINUTES: "1" },
  };
  assert.equal(resolveIdleSleepMinutes(customLocal), 1);
  assert.equal(resolveServiceIdleSleepMinutes("workers", customLocal), 1);
  assert.equal(resolveServiceIdleSleepMinutes("realtime", customLocal), 1);

  const realtimeAwakeOnly = {
    mode: "local",
    env: { MEMEX_REALTIME_IDLE_SLEEP_MINUTES: "0" },
  };
  assert.equal(
    resolveIdleSleepMinutes(realtimeAwakeOnly),
    LOCAL_DEFAULT_IDLE_SLEEP_MINUTES,
  );
  assert.equal(
    resolveServiceIdleSleepMinutes("qdrant", realtimeAwakeOnly),
    LOCAL_DEFAULT_IDLE_SLEEP_MINUTES,
  );
  assert.equal(
    resolveServiceIdleSleepMinutes("realtime", realtimeAwakeOnly),
    0,
  );
});

test("shouldWatchLocalRuntime disables --watch when idle sleep is on or disabled for E2E", () => {
  assert.equal(shouldWatchLocalRuntime({ mode: "local", env: {} }), false);
  assert.equal(
    shouldWatchLocalRuntime({
      mode: "local",
      env: { MEMEX_IDLE_SLEEP_MINUTES: "0" },
    }),
    true,
  );
  assert.equal(
    shouldWatchLocalRuntime({
      mode: "local",
      env: {
        MEMEX_IDLE_SLEEP_MINUTES: "0",
        MEMEX_LAUNCHER_DISABLE_WATCH: "true",
      },
    }),
    false,
  );
  assert.equal(
    shouldWatchLocalRuntime({ mode: "self-hosted", env: {} }),
    false,
  );
});

test("applyPerformanceSettings propagates local idle-sleep default and respects explicit 0", async () => {
  const makeRegistry = () =>
    new Map([
      ["core", { name: "core", args: ["core.mjs"], env: {} }],
      ["workers", { name: "workers", args: ["workers.js"], env: {} }],
      [
        "provider-runtime",
        { name: "provider-runtime", args: ["provider-runtime.js"], env: {} },
      ],
    ]);

  const localDefault = await Effect.runPromise(
    applyPerformanceSettings(makeRegistry(), {
      mode: "local",
      env: {},
    }),
  );
  for (const name of ["core", "workers", "provider-runtime"]) {
    assert.equal(
      localDefault.get(name)?.env.MEMEX_IDLE_SLEEP_MINUTES,
      String(LOCAL_DEFAULT_IDLE_SLEEP_MINUTES),
    );
  }

  const localDisabled = await Effect.runPromise(
    applyPerformanceSettings(makeRegistry(), {
      mode: "local",
      env: { MEMEX_IDLE_SLEEP_MINUTES: "0" },
    }),
  );
  for (const name of ["core", "workers", "provider-runtime"]) {
    assert.equal(
      localDisabled.get(name)?.env.MEMEX_IDLE_SLEEP_MINUTES,
      undefined,
    );
  }

  const selfHostedDefault = await Effect.runPromise(
    applyPerformanceSettings(makeRegistry(), {
      mode: "self-hosted",
      env: {},
    }),
  );
  for (const name of ["core", "workers", "provider-runtime"]) {
    assert.equal(
      selfHostedDefault.get(name)?.env.MEMEX_IDLE_SLEEP_MINUTES,
      undefined,
    );
  }
});
