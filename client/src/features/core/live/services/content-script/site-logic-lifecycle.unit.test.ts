import { expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import {
  InitializationCancelledError,
  Logic,
} from "@app/common/features/core/logic/logic";
import { createSiteLogicLifecycle } from "./site-logic-lifecycle";

type SiteLogicDeps = { log: string[]; name: string; startError?: Error };

/** A site Logic that records each start and stop in one shared log. */
class RecordingSiteLogic extends Logic<SiteLogicDeps, Record<string, never>> {
  constructor(deps: SiteLogicDeps) {
    super({ deps, initialState: {} });
  }

  protected override async onInitialize(): Promise<void> {
    const { log, name, startError } = this.deps;
    if (startError) {
      throw startError;
    }
    log.push(`start ${name}`);
    this.registerCleanup(() => log.push(`stop ${name}`));
  }
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

it("starts, stops and starts the site logic again", async () => {
  const log: string[] = [];
  const logics = ["a", "b"].map(
    (name) => new RecordingSiteLogic({ log, name }),
  );
  const lifecycle = createSiteLogicLifecycle({ getLogics: () => logics });
  await settle();
  expect(log).toEqual([]);

  await lifecycle.initialize();
  expect(log).toEqual(["start a", "start b"]);

  await lifecycle.cleanup();
  expect(log.slice(2)).toEqual(["stop a", "stop b"]);

  await lifecycle.initialize();
  expect(log.slice(4)).toEqual(["start a", "start b"]);
});

it("does not fail a start that a stop interrupts", async () => {
  const log: string[] = [];
  const logic = new RecordingSiteLogic({ log, name: "a" });
  const lifecycle = createSiteLogicLifecycle({ getLogics: () => [logic] });

  const started = lifecycle.initialize();
  await lifecycle.cleanup();
  await expect(started).resolves.toBeUndefined();
  expect(log).toEqual([]);
});

it("rejects when site logic cannot start", async () => {
  const startError = new Error("no document");
  const logic = new RecordingSiteLogic({ log: [], name: "a", startError });
  const lifecycle = createSiteLogicLifecycle({ getLogics: () => [logic] });

  await expect(lifecycle.initialize()).rejects.toBe(startError);
});

it("stops all site logic when one of them fails to stop", async () => {
  const log: string[] = [];
  const stopError = new Error("stop failed");
  const failing = {
    initialize: async () => {},
    cleanup: () => Promise.reject(stopError),
  };
  const logics = [failing, new RecordingSiteLogic({ log, name: "a" })];
  const lifecycle = createSiteLogicLifecycle({ getLogics: () => logics });

  await lifecycle.initialize();
  await expect(lifecycle.cleanup()).rejects.toBe(stopError);
  expect(log).toEqual(["start a", "stop a"]);
});

it("starts late logic after its load, without a wait in the start", async () => {
  const log: string[] = [];
  const load = createDeferred<RecordingSiteLogic>();
  const onError = vi.fn();
  const lifecycle = createSiteLogicLifecycle({
    getLogics: () => [],
    lateLogic: { load: () => load.promise, onError },
  });

  await lifecycle.initialize();
  expect(log).toEqual([]);
  load.resolve(new RecordingSiteLogic({ log, name: "late" }));
  await settle();
  expect(log).toEqual(["start late"]);
  expect(onError).not.toHaveBeenCalled();
});

it("does not start late logic that loads after the stop, until a restart", async () => {
  const log: string[] = [];
  const load = createDeferred<RecordingSiteLogic>();
  const onError = vi.fn();
  const lifecycle = createSiteLogicLifecycle({
    getLogics: () => [],
    lateLogic: { load: () => load.promise, onError },
  });

  await lifecycle.initialize();
  await lifecycle.cleanup();
  load.resolve(new RecordingSiteLogic({ log, name: "late" }));
  await settle();
  expect(log).toEqual([]);

  await lifecycle.initialize();
  await settle();
  expect(log).toEqual(["start late"]);
  expect(onError).not.toHaveBeenCalled();
});

it("reports a failed load and a failed start of late logic", async () => {
  const loadError = new Error("chunk is missing");
  const startError = new Error("no document");
  const load = vi
    .fn<() => Promise<RecordingSiteLogic>>()
    .mockRejectedValueOnce(loadError)
    .mockResolvedValueOnce(
      new RecordingSiteLogic({ log: [], name: "late", startError }),
    );
  const onError = vi.fn();
  const lifecycle = createSiteLogicLifecycle({
    getLogics: () => [],
    lateLogic: { load, onError },
  });

  await lifecycle.initialize();
  await settle();
  expect(onError.mock.calls).toEqual([[loadError]]);

  await lifecycle.cleanup();
  await lifecycle.initialize();
  await settle();
  expect(onError.mock.calls).toEqual([[loadError], [startError]]);
});

it("ignores an old load failure after restart", async () => {
  const first = createDeferred<RecordingSiteLogic>();
  const second = createDeferred<RecordingSiteLogic>();
  const errors: unknown[] = [];
  let loads = 0;
  const lifecycle = createSiteLogicLifecycle({
    getLogics: () => [],
    lateLogic: {
      load: () => (++loads === 1 ? first.promise : second.promise),
      onError: (error) => errors.push(error),
    },
  });

  await Promise.all([lifecycle.initialize(), lifecycle.initialize()]);
  expect(loads).toBe(1);
  await lifecycle.cleanup();
  await lifecycle.initialize();
  first.reject(new Error("old chunk is missing"));
  const activeError = new TypeError("current chunk is missing");
  second.reject(activeError);
  await settle();
  expect(errors).toHaveLength(1);
  expect(errors[0]).toBe(activeError);
  await lifecycle.cleanup();
});

it("releases a late listener outside the initial service list", async () => {
  const events = new EventEmitter<void>();
  let deliveries = 0;
  class Listener extends Logic<object, object> {
    protected override async onInitialize() {
      this.listen(events, () => {
        deliveries += 1;
      });
    }
  }
  const listener = new Listener({ deps: {}, initialState: {} });
  const lifecycle = createSiteLogicLifecycle({
    getLogics: () => [],
    lateLogic: {
      load: async () => listener,
      onError: (error) => {
        throw error;
      },
    },
  });

  await lifecycle.initialize();
  await settle();
  await events.emit();
  expect(deliveries).toBe(1);
  await lifecycle.cleanup();
  expect(events.size).toBe(0);
  await lifecycle.initialize();
  await settle();
  await events.emit();
  expect(deliveries).toBe(2);
  await lifecycle.cleanup();
  expect(events.size).toBe(0);
});

it("settles startup when a stopped plugin is still waiting", async () => {
  const started = createDeferred<void>();
  const pending = createDeferred<void>();
  const events = new EventEmitter<void>();
  class PendingLogic extends Logic<object, object> {
    protected override async onInitialize() {
      this.listen(events, () => {});
      started.resolve();
      await pending.promise;
    }
  }
  const plugin = new PendingLogic({ deps: {}, initialState: {} });
  const lifecycle = createSiteLogicLifecycle({ getLogics: () => [plugin] });
  const result = Promise.all([
    lifecycle.initialize(),
    lifecycle.initialize(),
  ]).then(() => "stopped");
  await started.promise;
  const cleanup = lifecycle.cleanup();
  try {
    expect(await Promise.race([result, settle()])).toBe("stopped");
    expect(events.size).toBe(1);
  } finally {
    pending.reject(new Error("old initialization failed"));
    await cleanup;
  }
  expect(events.size).toBe(0);
});

it("stops siblings concurrently once and waits for them before restarting", async () => {
  const log: string[] = [];
  const slow = createDeferred<void>();
  const slowError = new Error("slow cleanup failed");
  const fastError = new Error("fast cleanup failed");
  class SlowLogic extends RecordingSiteLogic {
    protected override onCleanup() {
      return slow.promise;
    }
  }
  class FastLogic extends RecordingSiteLogic {
    protected override async onCleanup() {
      throw fastError;
    }
  }
  const first = new SlowLogic({ log, name: "slow" });
  const second = new FastLogic({ log, name: "fast" });
  const lifecycle = createSiteLogicLifecycle({
    getLogics: () => [first, second, first],
  });
  await Promise.all([lifecycle.initialize(), lifecycle.initialize()]);
  const stopped = Promise.allSettled([
    lifecycle.cleanup(),
    lifecycle.cleanup(),
  ]);
  const restart = lifecycle.initialize();
  await settle();
  expect(log).toEqual(["start slow", "start fast", "stop fast"]);
  slow.reject(slowError);
  for (const result of await stopped) {
    expect(result.status).toBe("rejected");
    if (result.status === "rejected") {
      expect(result.reason).toBeInstanceOf(AggregateError);
      const failures: AggregateError[] = result.reason.errors;
      expect(failures).toHaveLength(2);
      expect(failures[0].errors[0]).toBe(slowError);
      expect(failures[1].errors[0]).toBe(fastError);
    }
  }
  await restart;
  expect(log).toEqual([
    "start slow",
    "start fast",
    "stop fast",
    "stop slow",
    "start slow",
    "start fast",
  ]);
});

it("keeps a sibling failure visible when another plugin cancels", async () => {
  const failure = new Error("site failed to initialize", {
    cause: new TypeError(),
  });
  failure.name = "InitializationCancelledError";
  const log: string[] = [];
  const logics = [new InitializationCancelledError(), failure].map(
    (startError) => new RecordingSiteLogic({ log, name: "site", startError }),
  );
  const lifecycle = createSiteLogicLifecycle({ getLogics: () => logics });
  await expect(lifecycle.initialize()).rejects.toBe(failure);
  await lifecycle.cleanup();
});

it("waits for a cached late plugin and reports its startup error only once", async () => {
  const failure = new Error("site failed to initialize");
  const logic = new RecordingSiteLogic({
    log: [],
    name: "site",
    startError: failure,
  });
  const errors: unknown[] = [];
  const lifecycle = createSiteLogicLifecycle({
    getLogics: () => [logic],
    lateLogic: {
      load: async () => logic,
      onError: (error) => errors.push(error),
    },
  });
  await expect(lifecycle.initialize()).rejects.toBe(failure);
  await lifecycle.cleanup();
  expect(errors).toEqual([]);
});
