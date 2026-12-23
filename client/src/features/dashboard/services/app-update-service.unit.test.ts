import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { resetAppShellCache } from "./app-update-service";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(["response", "timeout", "failure", "interruption"])(
  "releases the reset channel after %s",
  async (outcome) => {
    vi.useFakeTimers();
    const owner = new AbortController();
    const posted = Promise.withResolvers<void>();
    const channel = new MessageChannel();
    const close = vi.spyOn(channel.port1, "close");
    const closePeer = vi.spyOn(channel.port2, "close");
    const failure = new DOMException("Invalid state", "InvalidStateError");
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal(
      "MessageChannel",
      class {
        port1 = channel.port1;
        port2 = channel.port2;
      },
    );
    vi.stubGlobal("navigator", {
      serviceWorker: {
        getRegistration: async () => ({
          active: {
            postMessage() {
              posted.resolve();
              if (outcome === "failure") throw failure;
              if (outcome === "response")
                channel.port1.dispatchEvent(new MessageEvent("message"));
            },
          },
        }),
      },
    });
    const reset = Effect.runPromise(resetAppShellCache(), {
      signal: owner.signal,
    });
    if (outcome === "failure") {
      await expect(reset).rejects.toBe(failure);
    } else if (outcome === "interruption") {
      await posted.promise;
      owner.abort();
      await expect(reset).rejects.toBeDefined();
    } else {
      if (outcome === "timeout") await vi.runAllTimersAsync();
      await reset;
    }
    expect(close).toHaveBeenCalledOnce();
    expect(closePeer).toHaveBeenCalledOnce();
    expect(channel.port1.onmessage).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  },
);
