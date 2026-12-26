import type { Window as TestWindow } from "happy-dom";
import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { player } from "./x-video-summary-content-script-logic-test-fixtures";

const TWEET_PATH = "/BecomingCritter/status/2042103586167955910";
const TWEET_URL = `https://x.com${TWEET_PATH}`;
const TWEET_ARTICLE = `
  <article>
    <a href="${TWEET_PATH}"><time>1h</time></a>
    <p>Real X video post</p>
    ${player()}
  </article>`;

const DOM_CLASSES = [
  "Element",
  "HTMLElement",
  "HTMLAnchorElement",
  "HTMLButtonElement",
  "HTMLImageElement",
  "HTMLVideoElement",
  "SVGElement",
  "SVGSVGElement",
  "DOMParser",
  "MutationObserver",
] as const;

it("reports a failed onboarding summary progress write once even after cleanup", async () => {
  const app = await setupSharedReadApp();
  const page = window as unknown as TestWindow;
  page.happyDOM.setURL(TWEET_URL);
  for (const name of DOM_CLASSES) vi.stubGlobal(name, page[name]);
  vi.stubGlobal("CSS", { supports: () => true });
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", ((input, init) => {
    if (String(input).endsWith(".svg")) {
      return Promise.resolve(
        new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      );
    }
    return realFetch(input, init);
  }) as typeof fetch);
  document.body.innerHTML = TWEET_ARTICLE;

  const events = new EventEmitter<ExtUIEvent>();
  const services = setupContentScriptTestServices({
    webExtAPIs: app.webExtAPIs,
    window,
    document,
    runtimeConfig: createAppRuntimeConfig(),
    bgModules: app.bgModules,
  });
  const logic = services.xVideoSummary!;
  logic.attachEvents(events, {
    getUserId: () => app.globalLogic.state.user?.id,
    getHighlightColor: () => undefined,
    cacheEntities: (entities) =>
      app.globalLogic.addContentEntitiesToCache(entities),
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());

  await vi.waitFor(() => {
    expect(
      document.querySelector(".memex-x-video-summary-button"),
    ).not.toBeNull();
  });

  const targetElement = document.querySelector<HTMLElement>(
    ".memex-x-video-summary-button",
  )!;
  const onboarding = app.holdNext("user_profiles");

  events.emitDetached({
    type: "videoActionRequested",
    action: "ask",
    targetElement,
  });
  await onboarding.reached;

  await logic.cleanup();
  onboarding.fail(new Error("onboarding offline"));

  await vi.waitFor(
    () => {
      expect(app.capturedErrors).toHaveLength(1);
    },
    { timeout: 10_000 },
  );
  expect(app.capturedErrors[0]).toMatchObject({
    type: "captureError",
    options: {
      context: "onboarding X summary progress",
      errorClass: "red",
    },
  });
}, 30_000);
