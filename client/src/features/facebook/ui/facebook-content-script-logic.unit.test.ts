// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://www.facebook.com/reel/123"}
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { afterEach, expect, it, vi } from "vitest";
import { FacebookContentScriptLogic } from "./facebook-content-script-logic";

afterEach(() => {
  document.body.innerHTML = "";
});

function setup() {
  document.body.innerHTML = `
    <main>
      <div id="controls">
        <div role="button" aria-label="Like"></div>
        <div role="button" aria-label="React"></div>
      </div>
      <video></video>
      <div role="button" aria-label="More options"></div>
      <div role="menuitem"><span>Save reel</span></div>
    </main>`;
  // Facebook can stop the click before it reaches the document.
  document
    .querySelector("main")!
    .addEventListener("click", (event) => event.stopPropagation());
  const getSettingsForSettingsRoute = vi
    .fn()
    .mockRejectedValue(new Error("offline"));
  const logic = new FacebookContentScriptLogic({
    window,
    document,
    bgModules: {
      settings: { getSettingsForSettingsRoute },
      errorHandling: { events: { emitDetached: vi.fn() } },
    },
  } as unknown as ConstructorParameters<typeof FacebookContentScriptLogic>[0]);
  const click = async (selector: string) => {
    document.querySelector<HTMLElement>(selector)!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { logic, saves: getSettingsForSettingsRoute, click };
}

it("handles a click on Like one time while it runs", async () => {
  const { logic, saves, click } = setup();
  const like = '[aria-label="Like"]';
  await click(like);
  expect(saves).not.toHaveBeenCalled();

  await logic.initialize();
  await click(like);
  expect(saves).toHaveBeenCalledTimes(1);

  await logic.cleanup();
  await click(like);
  expect(saves).toHaveBeenCalledTimes(1);

  await logic.initialize();
  await click(like);
  expect(saves).toHaveBeenCalledTimes(2);
  await logic.cleanup();
});

it("forgets the open menu of a reel at a restart", async () => {
  const { logic, saves, click } = setup();
  const more = '[aria-label="More options"]';
  const save = '[role="menuitem"]';
  await logic.initialize();
  await click(more);
  await click(save);
  expect(saves).toHaveBeenCalledTimes(1);

  await click(more);
  await logic.cleanup();
  await logic.initialize();
  await click(save);
  expect(saves).toHaveBeenCalledTimes(1);
  await logic.cleanup();
});

/** Clicks Like and stops the script while the save still runs. */
async function likeThenStop(answer: Promise<unknown>) {
  const { click } = setup();
  const reported: unknown[] = [];
  const statuses: unknown[] = [];
  const requestUpgradeFlow = vi
    .fn()
    .mockRejectedValue(new Error("the browser blocked the page"));
  const logic = new FacebookContentScriptLogic({
    window,
    document,
    getServices: () => ({ upgradeFlow: { requestUpgradeFlow } }),
    bgModules: {
      settings: { getSettingsForSettingsRoute: async () => null },
      pageInteractions: { saveFacebookReelFromFeed: () => answer },
      errorHandling: {
        events: { emitDetached: (event: unknown) => reported.push(event) },
      },
    },
  } as unknown as ConstructorParameters<typeof FacebookContentScriptLogic>[0]);
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => {
    if (event.type === "showSaveNotification") statuses.push(event.status);
  });
  logic.attachEvents(events);
  await logic.initialize();
  await click('[aria-label="Like"]');
  await logic.cleanup();
  return { reported, statuses, requestUpgradeFlow };
}

it("shows the result of a save that ends after the stop", async () => {
  const save = Promise.withResolvers<unknown>();
  const { reported, statuses } = await likeThenStop(save.promise);
  expect(statuses).toEqual(["saving"]);

  save.resolve({ id: "row-1" });

  await vi.waitFor(() => expect(statuses).toEqual(["saving", "success"]));
  expect(reported).toEqual([]);
});

it("reports a save once that fails after the stop", async () => {
  const save = Promise.withResolvers<unknown>();
  const { reported, statuses } = await likeThenStop(save.promise);
  const error = new Error("offline");

  save.reject(error);

  await vi.waitFor(() => expect(statuses).toEqual(["saving", "error"]));
  expect(reported).toEqual([
    {
      type: "captureError",
      error,
      options: { context: "cs-facebook-reel-save", errorClass: "red" },
    },
  ]);
});

it("reports a pricing page that does not open", async () => {
  const save = Promise.withResolvers<unknown>();
  const { reported, requestUpgradeFlow } = await likeThenStop(save.promise);

  save.reject(
    Object.assign(new Error("no credits"), {
      errorCode: "INSUFFICIENT_CREDITS",
    }),
  );

  await vi.waitFor(() => expect(reported).toHaveLength(1));
  expect(requestUpgradeFlow).toHaveBeenCalledTimes(1);
  expect(reported).toEqual([
    {
      type: "captureError",
      error: new Error("the browser blocked the page"),
      options: { context: "cs-facebook-reel-save", errorClass: "red" },
    },
  ]);
});
