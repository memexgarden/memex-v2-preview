import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { LinkedInContentScriptLogic } from "./linkedin-content-script-logic";
import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { setupSiteScriptPage } from "@/features/core/tests/test-site-script-page";
import { setupLogicTest } from "@/features/core/tests/full-application";
import type { ExtUIEvent } from "@/features/core/live/ui/types";

const LINKEDIN_POST = encodeURIComponent("urn:li:activity:7300000000000000001");
const FEED_MENU = `<div>
  <div role="menuitem"><svg></svg><div><p>Save</p></div></div>
  <a role="menuitem" href="/preload/embed-modal/?targetUrn=${LINKEDIN_POST}"><svg></svg><div><p>Embed this post</p></div></a>
</div>`;

it("reports a failed LinkedIn save once after cleanup and follows rebound events", async () => {
  const { app, siteDeps } = await setupSiteScriptPage(
    "https://www.linkedin.com/feed/",
    FEED_MENU,
  );

  const requested = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  onTestFinished(() => answer.resolve());
  app.cloud.setMockResponse("save-content-entity", async () => {
    requested.resolve();
    await answer.promise;
    return { entity: { id: "unused" }, entities: [], isNew: true };
  });

  const logger = new MemoryLoggerService();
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

  const { logic } = await setupLogicTest({}, () => {
    const script = new LinkedInContentScriptLogic({
      ...siteDeps,
      services: { logger },
    });
    script.attachEvents(firstEvents);
    return script;
  });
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
  expect(
    logger.entries
      .filter((entry) => entry.level === "error")
      .map((entry) => entry.message),
  ).toEqual(["Memex: Failed to save LinkedIn post"]);
}, 30_000);
