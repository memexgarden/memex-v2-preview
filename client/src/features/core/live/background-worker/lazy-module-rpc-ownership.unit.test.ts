import { describe, expect, it, onTestFinished, vi } from "vitest";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import {
  createRpcClient,
  createRpcServer,
  isAbortError,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import {
  WebExtensionBackgroundLogic,
  type Deps as ExtensionDeps,
} from "@/features/web-extension-api/logic/web-extension-background-logic";
import type { WebExtensionBackgroundRemoteInterface } from "@/features/web-extension-api/logic/types";
import {
  EntitlementsBackgroundLogic,
  type Deps as EntitlementsDeps,
} from "@/features/entitlements/logic/entitlements-background-logic";
import type { EntitlementsBackgroundRemoteInterface } from "@/features/entitlements/logic/types";
import {
  collect,
  createSearchBackgroundHarness,
  fromEvents,
  resultsEvent,
} from "@/features/search/logic/test-search-background-module";
import type { SearchBackgroundRemoteInterface } from "@/features/search/logic/types";
import { lazyBackgroundModule } from "./lazy-module";

interface ProbeState {
  writes: number;
  lastValue: string | null;
}

interface ProbeApi {
  events: EventEmitter<void>;
  readWithSignal: (
    label: string,
    mode?: "resolve" | "throw" | "wait",
  ) => Promise<{ label: string; tabId?: number }>;
  streamValues: (
    mode?: "complete" | "throw" | "wait",
  ) => AsyncIterableIterator<string>;
  writeValue: (value: string) => Promise<number>;
  checkIdentity: () => Promise<boolean>;
}

class ProbeLogic extends LogicWithRPC<
  {
    onReadStarted?: (info: {
      label: string;
      signal: AbortSignal;
      tabId?: number;
    }) => void;
    onStreamStarted?: (signal: AbortSignal) => void;
    waitForWrite?: () => Promise<void>;
  },
  ProbeState,
  void,
  ProbeApi
> {
  instanceCounter = 0;

  remoteInterface: ProbeApi = this.createRemoteInterface({
    events: this.events,
    readWithSignal: this.readWithSignal,
    streamValues: this.streamValues,
    writeValue: this.writeValue,
    checkIdentity: this.checkIdentity,
  });

  constructor(deps: ProbeLogic["deps"] = {}) {
    super({ deps, initialState: { writes: 0, lastValue: null } });
  }

  get moduleSignal(): AbortSignal {
    return this.signal;
  }

  get leakedRpcContext() {
    return this.rpcContext;
  }

  readWithSignal(
    label: string,
    mode: "resolve" | "throw" | "wait" = "resolve",
  ): Promise<{ label: string; tabId?: number }> {
    const tabId = this.rpcContext?.callingTabId;
    return this.withRpcReadSignal(async (signal) => {
      this.deps.onReadStarted?.({ label, signal, tabId });
      signal.throwIfAborted();
      if (mode === "throw") {
        throw new Error(`read failed: ${label}`);
      }
      if (mode === "wait") {
        await new Promise<void>((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        });
      }
      return { label, tabId };
    });
  }

  streamValues(
    mode: "complete" | "throw" | "wait" = "complete",
  ): AsyncIterableIterator<string> {
    return this.withRpcReadStream(
      async function* (this: ProbeLogic, signal: AbortSignal) {
        this.deps.onStreamStarted?.(signal);
        signal.throwIfAborted();
        if (mode === "throw") {
          throw new Error("stream failed");
        }
        yield "first";
        if (mode === "wait") {
          await new Promise<void>((_, reject) => {
            if (signal.aborted) {
              reject(signal.reason);
              return;
            }
            signal.addEventListener("abort", () => reject(signal.reason), {
              once: true,
            });
          });
        }
        yield "second";
      }.bind(this),
    );
  }

  async writeValue(value: string): Promise<number> {
    if (this.deps.waitForWrite) {
      await this.deps.waitForWrite();
    }
    this.instanceCounter += 1;
    this.setState({ writes: this.state.writes + 1, lastValue: value });
    return this.instanceCounter;
  }

  async checkIdentity(): Promise<boolean> {
    return this === this.selfReference;
  }

  private readonly selfReference = this;
}

function trackListeners(signal: AbortSignal) {
  const add = vi.spyOn(signal, "addEventListener");
  const remove = vi.spyOn(signal, "removeEventListener");
  return {
    retained() {
      return add.mock.calls.length - remove.mock.calls.length;
    },
  };
}

function setupLazyProbe(deps: ProbeLogic["deps"] = {}) {
  let logic: ProbeLogic | undefined;
  let constructCount = 0;
  const gate = Promise.withResolvers<void>();
  let gated = false;

  const lazy = lazyBackgroundModule(
    { captureError: vi.fn() },
    async () => {
      constructCount += 1;
      if (gated) {
        await gate.promise;
      }
      logic = new ProbeLogic(deps);
      return logic;
    },
    {
      readWithSignal: "call",
      streamValues: "stream",
      writeValue: "call",
      checkIdentity: "call",
    },
  );

  const transport = new DirectRpcTransport();
  const unregister = createRpcServer(transport, { probe: lazy.module });
  const client = createRpcClient<{ probe: ProbeApi }>(transport);

  onTestFinished(async () => {
    gate.resolve();
    unregister();
    transport.destroy();
    await lazy.module.cleanup();
  });

  return {
    lazy,
    transport,
    client,
    getLogic: () => logic,
    count: () => constructCount,
    hold: () => {
      gated = true;
    },
    release: () => gate.resolve(),
  };
}

describe("lazyBackgroundModule and LogicWithRPC ownership", () => {
  it("propagates isolated per-call rpcContext through lazy creation", async () => {
    const started = new Map<string, AbortSignal>();
    const firstReady = Promise.withResolvers<void>();
    const secondReady = Promise.withResolvers<void>();
    const { lazy, count, hold, release } = setupLazyProbe({
      onReadStarted: ({ label, signal }) => {
        started.set(label, signal);
        if (label === "a") firstReady.resolve();
        if (label === "b") secondReady.resolve();
      },
    });

    hold();
    const callerA = new AbortController();
    const callerB = new AbortController();
    function clientFor(callingTabId: number) {
      const transport = new DirectRpcTransport({
        defaultContext: { callingTabId },
      });
      const unregister = createRpcServer(transport, { probe: lazy.module });
      onTestFinished(() => {
        unregister();
        transport.destroy();
      });
      return createRpcClient<{ probe: ProbeApi }>(transport);
    }
    const clientA = clientFor(101);
    const clientB = clientFor(202);
    const callA = clientA
      .probe({ signal: callerA.signal })
      .readWithSignal("a", "wait");
    const callB = clientB
      .probe({ signal: callerB.signal })
      .readWithSignal("b", "resolve");

    release();
    await Promise.all([firstReady.promise, secondReady.promise]);

    await expect(callB).resolves.toEqual({ label: "b", tabId: 202 });
    expect(started.get("a")?.aborted).toBe(false);

    callerA.abort(new DOMException("cancelled a", "AbortError"));
    await expect(callA).rejects.toSatisfy((err: unknown) => isAbortError(err));
    expect(started.get("a")?.aborted).toBe(true);
    expect(callerB.signal.aborted).toBe(false);
    expect(count()).toBe(1);
  });

  it("preserves module identity, direct invocation, and class state", async () => {
    const { lazy, client, getLogic } = setupLazyProbe();

    await expect(lazy.module.remoteInterface.checkIdentity()).resolves.toBe(
      true,
    );
    const logic = getLogic();
    if (!logic) throw new Error("Expected lazy module to construct");

    await expect(logic.remoteInterface.checkIdentity()).resolves.toBe(true);

    await expect(client.probe.writeValue("alpha")).resolves.toBe(1);
    await expect(lazy.module.remoteInterface.writeValue("beta")).resolves.toBe(
      2,
    );
    expect(logic.instanceCounter).toBe(2);
    expect(logic.state).toEqual({ writes: 2, lastValue: "beta" });
    expect(logic.leakedRpcContext).toBeUndefined();
  });

  it("releases listeners after reads", async () => {
    const started = Promise.withResolvers<void>();
    const teardownStarted = Promise.withResolvers<void>();
    const { lazy, client, getLogic } = setupLazyProbe({
      onReadStarted: ({ label }) => {
        if (label === "abort") started.resolve();
        if (label === "teardown") teardownStarted.resolve();
      },
    });

    await lazy.load();
    const logic = getLogic();
    if (!logic) throw new Error("Expected lazy module to load");
    const ownerCount = trackListeners(logic.moduleSignal);

    const callerOk = new AbortController();
    const okCount = trackListeners(callerOk.signal);
    await expect(
      client.probe({ signal: callerOk.signal }).readWithSignal("ok", "resolve"),
    ).resolves.toEqual({ label: "ok", tabId: undefined });
    expect(ownerCount.retained()).toBe(0);
    expect(okCount.retained()).toBe(0);

    const callerErr = new AbortController();
    const errCount = trackListeners(callerErr.signal);
    await expect(
      client.probe({ signal: callerErr.signal }).readWithSignal("err", "throw"),
    ).rejects.toThrow("read failed: err");
    expect(ownerCount.retained()).toBe(0);
    expect(errCount.retained()).toBe(0);

    const callerAbort = new AbortController();
    const abortCount = trackListeners(callerAbort.signal);
    const abortedCall = client
      .probe({ signal: callerAbort.signal })
      .readWithSignal("abort", "wait");
    await started.promise;
    callerAbort.abort();
    await expect(abortedCall).rejects.toSatisfy((err: unknown) =>
      isAbortError(err),
    );
    expect(ownerCount.retained()).toBe(0);
    expect(abortCount.retained()).toBe(0);

    const callerTeardown = new AbortController();
    const teardownCount = trackListeners(callerTeardown.signal);
    const teardownCall = client
      .probe({ signal: callerTeardown.signal })
      .readWithSignal("teardown", "wait");
    await teardownStarted.promise;
    await lazy.module.cleanup();
    await expect(teardownCall).rejects.toSatisfy((err: unknown) =>
      isAbortError(err),
    );
    expect(ownerCount.retained()).toBe(0);
    expect(teardownCount.retained()).toBe(0);
  });

  it("releases listeners after streams", async () => {
    const { lazy, client, getLogic } = setupLazyProbe();

    await lazy.load();
    const logic = getLogic();
    if (!logic) throw new Error("Expected lazy module to load");
    const ownerCount = trackListeners(logic.moduleSignal);

    const callerComplete = new AbortController();
    const completeCount = trackListeners(callerComplete.signal);
    await expect(
      collect(
        client
          .probe({ signal: callerComplete.signal })
          .streamValues("complete"),
      ),
    ).resolves.toEqual(["first", "second"]);
    expect(ownerCount.retained()).toBe(0);
    expect(completeCount.retained()).toBe(0);

    const callerErr = new AbortController();
    const errCount = trackListeners(callerErr.signal);
    await expect(
      collect(client.probe({ signal: callerErr.signal }).streamValues("throw")),
    ).rejects.toThrow("stream failed");
    expect(ownerCount.retained()).toBe(0);
    expect(errCount.retained()).toBe(0);

    const callerBreak = new AbortController();
    const breakCount = trackListeners(callerBreak.signal);
    const seen: string[] = [];
    for await (const item of client
      .probe({ signal: callerBreak.signal })
      .streamValues("wait")) {
      seen.push(item);
      break;
    }
    expect(seen).toEqual(["first"]);
    expect(ownerCount.retained()).toBe(0);
    expect(breakCount.retained()).toBe(0);

    const callerAbort = new AbortController();
    const abortCount = trackListeners(callerAbort.signal);
    const abortStream = client
      .probe({ signal: callerAbort.signal })
      .streamValues("wait");
    await expect(abortStream.next()).resolves.toEqual({
      done: false,
      value: "first",
    });
    const blockedNext = abortStream.next();
    callerAbort.abort();
    await expect(blockedNext).rejects.toSatisfy((err: unknown) =>
      isAbortError(err),
    );
    expect(ownerCount.retained()).toBe(0);
    expect(abortCount.retained()).toBe(0);

    const callerTeardown = new AbortController();
    const teardownCount = trackListeners(callerTeardown.signal);
    const teardownStream = client
      .probe({ signal: callerTeardown.signal })
      .streamValues("wait");
    await expect(teardownStream.next()).resolves.toEqual({
      done: false,
      value: "first",
    });
    const teardownNext = teardownStream.next();
    await lazy.module.cleanup();
    await expect(teardownNext).rejects.toSatisfy((err: unknown) =>
      isAbortError(err),
    );
    expect(ownerCount.retained()).toBe(0);
    expect(teardownCount.retained()).toBe(0);
  });

  it("skips reads and streams cancelled during load", async () => {
    const onReadStarted = vi.fn();
    const onStreamStarted = vi.fn();
    const { client, hold, release } = setupLazyProbe({
      onReadStarted,
      onStreamStarted,
    });

    hold();
    const caller = new AbortController();
    const callerCount = trackListeners(caller.signal);

    const stream = client
      .probe({ signal: caller.signal })
      .streamValues("complete");
    const next = stream.next();
    const read = client
      .probe({ signal: caller.signal })
      .readWithSignal("pending");
    caller.abort();
    release();

    await expect(next).rejects.toSatisfy((err: unknown) => isAbortError(err));
    await expect(read).rejects.toSatisfy(isAbortError);
    expect(onReadStarted).not.toHaveBeenCalled();
    expect(onStreamStarted).not.toHaveBeenCalled();
    expect(callerCount.retained()).toBe(0);
  });

  it("isolates writes from caller and default view signals (Rule W)", async () => {
    const writeGate = Promise.withResolvers<void>();
    const { lazy, getLogic, hold, release } = setupLazyProbe({
      waitForWrite: () => writeGate.promise,
    });

    const viewController = new AbortController();
    const transport = new DirectRpcTransport({
      defaultContext: { signal: viewController.signal },
    });
    const unregister = createRpcServer(transport, { probe: lazy.module });
    const client = createRpcClient<{ probe: ProbeApi }>(transport);
    onTestFinished(() => {
      unregister();
      transport.destroy();
    });

    hold();
    const pendingWrite = client.probe.writeValue("persisted-after-unmount");
    viewController.abort();
    release();
    writeGate.resolve();

    await expect(pendingWrite).resolves.toBe(1);
    expect(getLogic()?.state).toEqual({
      writes: 1,
      lastValue: "persisted-after-unmount",
    });
  });

  it("preserves the calling tab for extension notifications", async () => {
    const notifyWhenCustomElementDefined = vi.fn(async () => undefined);
    const deps: Pick<ExtensionDeps, "pageElementService"> = {
      pageElementService: { notifyWhenCustomElementDefined },
    };
    const lazy = lazyBackgroundModule(
      { captureError: vi.fn() },
      async () => new WebExtensionBackgroundLogic(deps as ExtensionDeps),
      {
        openOptionsPage: "call",
        openTab: "call",
        notifyWhenCustomElementDefined: "call",
      },
    );

    const transport = new DirectRpcTransport({
      defaultContext: { callingTabId: 42 },
    });
    const unregister = createRpcServer(transport, {
      webExtension: lazy.module,
    });
    const client = createRpcClient<{
      webExtension: WebExtensionBackgroundRemoteInterface;
    }>(transport);
    onTestFinished(async () => {
      unregister();
      transport.destroy();
      await lazy.module.cleanup();
    });

    await client.webExtension.notifyWhenCustomElementDefined({
      tagName: "memex-sidebar",
      eventName: "defined",
    });

    expect(notifyWhenCustomElementDefined).toHaveBeenCalledExactlyOnceWith({
      tagName: "memex-sidebar",
      eventName: "defined",
      tabId: 42,
    });
  });

  it("releases listeners after repeated search streams", async () => {
    const { logic } = await createSearchBackgroundHarness({
      stream: fromEvents([resultsEvent()]),
    });
    const lazy = lazyBackgroundModule(
      { captureError: vi.fn() },
      async () => logic,
      Object.fromEntries(
        Object.keys(logic.remoteInterface)
          .filter((key) => key !== "events")
          .map((key) => [
            key,
            key === "streamSearchContent" ? "stream" : "call",
          ]),
      ) as Parameters<typeof lazyBackgroundModule<typeof logic>>[2],
    );

    const transport = new DirectRpcTransport();
    const unregister = createRpcServer(transport, { search: lazy.module });
    const client = createRpcClient<{
      search: SearchBackgroundRemoteInterface;
    }>(transport);
    onTestFinished(async () => {
      unregister();
      transport.destroy();
      await lazy.module.cleanup();
    });

    const ownerCount = trackListeners(logic["signal"]);
    const caller = new AbortController();
    const callerCount = trackListeners(caller.signal);

    for (let i = 0; i < 4; i += 1) {
      const events = await collect(
        client
          .search({ signal: caller.signal })
          .streamSearchContent({ query: "apple" }),
      );
      expect(events).toHaveLength(1);
    }

    expect(ownerCount.retained()).toBe(0);
    expect(callerCount.retained()).toBe(0);
  });

  it("frees listeners on real EntitlementsBackgroundLogic.waitForCheckoutSuccess", async () => {
    const updates = new Set<
      (tabId: number, changeInfo: { url?: string }) => void
    >();
    const deps: Pick<EntitlementsDeps, "checkoutTabs"> = {
      checkoutTabs: {
        open: vi.fn(async () => ({})),
        close: vi.fn(async () => undefined),
        findByUrl: vi.fn(async () => []),
        activate: vi.fn(async () => undefined),
        addUpdateListener: (listener) => void updates.add(listener),
        removeUpdateListener: (listener) => void updates.delete(listener),
      },
    };
    const entitlements = new EntitlementsBackgroundLogic(
      deps as EntitlementsDeps,
    );

    const transport = new DirectRpcTransport();
    const unregister = createRpcServer(transport, { entitlements });
    const client = createRpcClient<{
      entitlements: EntitlementsBackgroundRemoteInterface;
    }>(transport);
    onTestFinished(async () => {
      unregister();
      transport.destroy();
      await entitlements.cleanup();
    });

    const ownerCount = trackListeners(entitlements["signal"]);

    const callerSuccess = new AbortController();
    const successCount = trackListeners(callerSuccess.signal);
    const waitSuccess = client
      .entitlements({ signal: callerSuccess.signal })
      .waitForCheckoutSuccess({ tabId: 7 });
    await Promise.resolve();
    for (const listener of updates) {
      listener(99, { url: entitlements.redirectUrl });
    }
    await waitSuccess;
    expect(updates.size).toBe(0);
    expect(ownerCount.retained()).toBe(0);
    expect(successCount.retained()).toBe(0);

    const callerAbort = new AbortController();
    const abortCount = trackListeners(callerAbort.signal);
    const waitAbort = client
      .entitlements({ signal: callerAbort.signal })
      .waitForCheckoutSuccess({ tabId: 7 });
    await Promise.resolve();
    callerAbort.abort();
    await expect(waitAbort).rejects.toSatisfy((err: unknown) =>
      isAbortError(err),
    );
    expect(updates.size).toBe(0);
    expect(ownerCount.retained()).toBe(0);
    expect(abortCount.retained()).toBe(0);
  });
});
