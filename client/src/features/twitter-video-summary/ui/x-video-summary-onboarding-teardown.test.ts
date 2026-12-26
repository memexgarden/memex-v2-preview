import { XVideoSummaryContentScriptLogic } from "./x-video-summary-content-script-logic";
import { TwitterVideoSummaryAssetService } from "../services/twitter-video-summary-asset-service";
import { expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { setupSiteScriptPage } from "@/features/core/tests/test-site-script-page";
import { setupLogicTest } from "@/features/core/tests/full-application";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  player,
  LOGO,
} from "./x-video-summary-content-script-logic-test-fixtures";

const TWEET_PATH = "/BecomingCritter/status/2042103586167955910";
const TWEET_URL = `https://x.com${TWEET_PATH}`;
const TWEET_ARTICLE = `
  <article>
    <a href="${TWEET_PATH}"><time>1h</time></a>
    <p>Real X video post</p>
    ${player()}
  </article>`;

it("reports a failed onboarding summary progress write once even after cleanup", async () => {
  const { app, siteDeps } = await setupSiteScriptPage(TWEET_URL, TWEET_ARTICLE);

  const events = new EventEmitter<ExtUIEvent>();
  const { logic } = await setupLogicTest({}, () => {
    const script = new XVideoSummaryContentScriptLogic({
      ...siteDeps,
      services: { webExtension: siteDeps.getServices().webExtension },
      assetService: new TwitterVideoSummaryAssetService({
        fetch: async () => new Response(LOGO),
      }),
      supportsCss: () => true,
    });
    script.attachEvents(events, {
      getUserId: () => app.globalLogic.state.user?.id,
      getHighlightColor: () => undefined,
      cacheEntities: (entities) =>
        app.globalLogic.addContentEntitiesToCache(entities),
    });
    return script;
  });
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
    startTime: null,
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
