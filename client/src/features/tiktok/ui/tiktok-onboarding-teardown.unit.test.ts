import type { Window as TestWindow } from "happy-dom";
import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { TIKTOK_FEED } from "@/features/core/tests/test-site-pages";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

const DOM_CLASSES = [
  "Element",
  "HTMLElement",
  "HTMLAnchorElement",
  "MutationObserver",
] as const;

it("reports a failed TikTok onboarding save write once even after cleanup", async () => {
  const app = await setupSharedReadApp();
  const page = window as unknown as TestWindow;
  page.happyDOM.setURL("https://www.tiktok.com/foryou");
  for (const name of DOM_CLASSES) vi.stubGlobal(name, page[name]);
  document.body.innerHTML = TIKTOK_FEED;

  app.cloud.setMockResponse("save-content-entity", async () => ({
    ok: true,
    processingRequestId: crypto.randomUUID(),
  }));

  const services = setupContentScriptTestServices({
    webExtAPIs: app.webExtAPIs,
    window,
    document,
    runtimeConfig: createAppRuntimeConfig(),
    bgModules: app.bgModules,
  });
  const tiktok = services.tiktok!;
  tiktok.attachEvents(new EventEmitter<ExtUIEvent>());
  await tiktok.initialize();
  onTestFinished(() => tiktok.cleanup());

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
