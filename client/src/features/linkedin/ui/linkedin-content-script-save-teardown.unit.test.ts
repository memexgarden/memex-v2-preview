import type { Window as TestWindow } from "happy-dom";
import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupContentScriptServices } from "@/features/core/live/services/content-script";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

const LINKEDIN_POST = encodeURIComponent("urn:li:activity:7300000000000000001");
const FEED_MENU = `<div>
  <div role="menuitem"><svg></svg><div><p>Save</p></div></div>
  <a role="menuitem" href="/preload/embed-modal/?targetUrn=${LINKEDIN_POST}"><svg></svg><div><p>Embed this post</p></div></a>
</div>`;

const DOM_CLASSES = [
  "Element",
  "HTMLElement",
  "HTMLAnchorElement",
  "MutationObserver",
  "MouseEvent",
  "DOMParser",
  "SVGElement",
  "SVGSVGElement",
] as const;

it("reports a failed LinkedIn save once after cleanup and follows rebound events", async () => {
  const app = await setupSharedReadApp();
  const page = window as unknown as TestWindow;
  page.happyDOM.setURL("https://www.linkedin.com/feed/");
  for (const name of DOM_CLASSES) vi.stubGlobal(name, page[name]);
  document.body.innerHTML = FEED_MENU;

  const requested = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  onTestFinished(() => answer.resolve());
  app.cloud.setMockResponse("save-content-entity", async () => {
    requested.resolve();
    await answer.promise;
    return { entity: { id: "unused" }, entities: [], isNew: true };
  });

  const services = setupContentScriptServices({
    webExtAPIs: app.webExtAPIs,
    window,
    document,
    runtimeConfig: createAppRuntimeConfig(),
    bgModules: app.bgModules,
  });
  const logged: string[] = [];
  vi.spyOn(services.logger, "error").mockImplementation((message) => {
    logged.push(message);
  });

  const firstShown: string[] = [];
  const firstEvents = new EventEmitter<ExtUIEvent>();
  firstEvents.listen((event) => {
    if (event.type === "showSaveNotification") firstShown.push(event.status);
  });

  const reboundShown: string[] = [];
  const reboundEvents = new EventEmitter<ExtUIEvent>();
  reboundEvents.listen((event) => {
    if (event.type === "showSaveNotification") reboundShown.push(event.status);
  });

  const logic = services.linkedin!;
  logic.attachEvents(firstEvents);
  await logic.initialize();
  onTestFinished(() => logic.cleanup());

  await vi.waitFor(() => {
    expect(
      document.querySelector(".memex-linkedin-save-post-menu-item"),
    ).not.toBeNull();
  });

  document
    .querySelector<HTMLElement>(".memex-linkedin-save-post-menu-item")!
    .click();
  await requested.promise;
  expect(firstShown).toEqual(["saving"]);

  logic.attachEvents(reboundEvents);
  await logic.cleanup();
  answer.reject(new Error("offline"));

  await vi.waitFor(
    () => {
      expect(reboundShown).toEqual(["error"]);
    },
    { timeout: 10_000 },
  );
  expect(firstShown).toEqual(["saving"]);
  expect(app.capturedErrors).toHaveLength(1);
  expect(app.capturedErrors[0]).toMatchObject({
    type: "captureError",
    options: { context: "linkedin:save-post", errorClass: "red" },
  });
  expect(logged).toEqual(["Memex: Failed to save LinkedIn post"]);
}, 30_000);
