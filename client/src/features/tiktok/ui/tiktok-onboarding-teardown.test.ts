import { TikTokContentScriptLogic } from "./tiktok-content-script-logic";
import { expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { setupSiteScriptPage } from "@/features/core/tests/test-site-script-page";
import { setupLogicTest } from "@/features/core/tests/full-application";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { TIKTOK_FEED } from "@/features/core/tests/test-site-pages";

it("reports a failed TikTok onboarding save write once even after cleanup", async () => {
  const { app, siteDeps } = await setupSiteScriptPage(
    "https://www.tiktok.com/foryou",
    TIKTOK_FEED,
  );

  app.cloud.setMockResponse("save-content-entity", async () => ({
    ok: true,
    processingRequestId: crypto.randomUUID(),
  }));

  const { logic: tiktok } = await setupLogicTest({}, () => {
    const script = new TikTokContentScriptLogic(siteDeps);
    script.attachEvents(new EventEmitter<ExtUIEvent>());
    return script;
  });
  const onboarding = app.holdNext("user_profiles");
  document.querySelector<HTMLElement>("button")!.click();
  await onboarding.reached;

  await tiktok.cleanup();
  onboarding.fail(new Error("onboarding offline"));

  await vi.waitFor(
    () => {
      expect(app.capturedErrors).toHaveLength(1);
    },
    { timeout: 10_000 },
  );
  expect(app.capturedErrors[0]).toMatchObject({
    type: "captureError",
    options: { context: "tiktok-onboarding-save", errorClass: "yellow" },
  });
}, 30_000);
