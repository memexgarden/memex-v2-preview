import { afterEach, expect, it, vi } from "vitest";
import { resetAppShellCache } from "./app-update-service";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(["response", "timeout", "failure"])(
  "releases the reset channel after %s",
  async (outcome) => {
    vi.useFakeTimers();
    const channel = new MessageChannel();
    const close = vi.spyOn(channel.port1, "close");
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
              if (outcome === "failure") throw failure;
              if (outcome === "response")
                channel.port1.dispatchEvent(new MessageEvent("message"));
            },
          },
        }),
      },
    });
    const reset = resetAppShellCache();
    if (outcome === "failure") {
      await expect(reset).rejects.toBe(failure);
    } else {
      if (outcome === "timeout") await vi.runAllTimersAsync();
      await reset;
    }
    expect(close).toHaveBeenCalledOnce();
    expect(channel.port1.onmessage).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  },
);
