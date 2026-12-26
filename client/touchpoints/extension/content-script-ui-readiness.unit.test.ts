import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { followUiReadiness } from "./content-script-ui-readiness";

type GlobalLogic = Parameters<typeof followUiReadiness>[0];

function setup() {
  const state = { loadState: "running", csLoadState: "pristine" };
  const listeners = new Set<() => void>();
  const events = {};
  const handleUiReady = vi.fn();
  const { handleSidebarReady, waitUntilReady } = followUiReadiness(
    {
      state,
      events,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } as unknown as GlobalLogic,
    { handleUiReady },
  );
  const update = async (change: Partial<typeof state>) => {
    Object.assign(state, change);
    for (const listener of listeners) listener();
    await new Promise((resolve) => setTimeout(resolve));
  };
  return { events, handleSidebarReady, handleUiReady, update, waitUntilReady };
}

it("reports the UI once, after the account, the page and the sidebar", async () => {
  const { events, handleSidebarReady, handleUiReady, update } = setup();
  handleSidebarReady();
  await update({ loadState: "success" });
  await update({ csLoadState: "success" });
  // The sidebar of the time before the account loaded listens no more.
  expect(handleUiReady).not.toHaveBeenCalled();
  handleSidebarReady();
  await update({});
  await update({ csLoadState: "success" });
  expect(handleUiReady).toHaveBeenCalledExactlyOnceWith(events);
});

it("also reports a UI whose page failed to load, which shows the error", async () => {
  const { handleSidebarReady, handleUiReady, update } = setup();
  await update({ loadState: "success" });
  handleSidebarReady();
  await update({ csLoadState: "error" });
  expect(handleUiReady).toHaveBeenCalledOnce();
});

it("waits for a sidebar that listens later than the page loaded", async () => {
  const { handleSidebarReady, handleUiReady, update, waitUntilReady } = setup();
  const start = Effect.runPromise(waitUntilReady);
  await update({ loadState: "success", csLoadState: "success" });
  expect(handleUiReady).not.toHaveBeenCalled();
  handleSidebarReady();
  await start;
  expect(handleUiReady).toHaveBeenCalledOnce();
});

it("reports a failed account load, after which no sidebar listens", async () => {
  const { handleUiReady, update } = setup();
  await update({ loadState: "error" });
  expect(handleUiReady).not.toHaveBeenCalled();
  await update({ csLoadState: "error" });
  expect(handleUiReady).toHaveBeenCalledOnce();
});

it("fails the start when the sidebar never listens", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const { handleUiReady, waitUntilReady } = setup();
  const start = Effect.runPromise(waitUntilReady);
  const failure = expect(start).rejects.toThrow("did not start to listen");
  await vi.advanceTimersByTimeAsync(10_000);
  await failure;
  expect(handleUiReady).not.toHaveBeenCalled();
});
