// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://www.linkedin.com/feed/"}
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { setupLogicTest } from "@/features/core/tests/full-application";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { createPageStateAccountReader } from "@/features/core/utils/save-account";
import { afterEach, expect, it } from "vitest";
import { LinkedInContentScriptLogic } from "./linkedin-content-script-logic";

const FEED_MENU =
  '<div role="menuitem" componentkey="k"><svg id="embed-small" componentkey="i"></svg><div><p>Save</p></div></div>' +
  '<a role="menuitem" href="/preload/embed-modal/?targetUrn=urn%3Ali%3Aactivity%3A1" target="_top" componentkey="k"><svg id="embed-small" componentkey="i"></svg><div><p>Embed this post</p></div></a>';

afterEach(() => {
  document.body.innerHTML = "";
});

const settle = async () => {
  for (let turn = 0; turn < 5; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

async function start(save: (input: unknown) => Promise<unknown>) {
  const emitted: Record<string, unknown>[] = [];
  const reported: unknown[] = [];
  const logged: unknown[] = [];
  const deps = {
    document,
    readSaveAccount: createPageStateAccountReader(() => ({ id: "user-1" })),
    services: { logger: { error: (message: string) => logged.push(message) } },
    bgModules: {
      pageInteractions: { saveContentEntity: save },
      errorHandling: {
        events: { emitDetached: (event: unknown) => reported.push(event) },
      },
    },
  } as unknown as ConstructorParameters<typeof LinkedInContentScriptLogic>[0];
  const { logic } = await setupLogicTest({}, () => {
    const created = new LinkedInContentScriptLogic(deps);
    const events = new EventEmitter<ExtUIEvent>();
    events.listen((event) => {
      emitted.push(event as unknown as Record<string, unknown>);
    });
    created.attachEvents(events);
    return created;
  });
  return { logic, emitted, reported, logged };
}

it("reports a failed LinkedIn save once even after cleanup", async () => {
  let rejectSave: (error: unknown) => void = () => {};
  const error = new Error("offline");
  const { logic, emitted, reported, logged } = await start(
    () =>
      new Promise((_, reject) => {
        rejectSave = reject;
      }),
  );

  const menu = document.createElement("div");
  menu.innerHTML = FEED_MENU;
  document.body.append(menu);
  await settle();

  const item = document.querySelector<HTMLElement>(
    ".memex-linkedin-save-post-menu-item",
  )!;
  item.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true }),
  );
  await settle();
  await logic.cleanup();
  rejectSave(error);
  await settle();

  expect(emitted.map((event) => [event.type, event.status])).toEqual([
    ["showSaveNotification", "saving"],
    ["showSaveNotification", "error"],
  ]);
  expect(reported).toEqual([
    {
      type: "captureError",
      error,
      options: { context: "linkedin:save-post", errorClass: "red" },
    },
  ]);
  expect(logged).toEqual(["Memex: Failed to save LinkedIn post"]);
});
