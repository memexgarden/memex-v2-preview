import type { Window as TestWindow } from "happy-dom";
import { expect, it, onTestFinished, vi } from "vitest";
import type { SaveContentFunctionInput } from "@app/common/features/page-interactions/handlers/types";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import { createPageStateAccountReader } from "@/features/core/utils/save-account";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { renderCapturedShortsDom } from "@/features/youtube/ui/test-captured-shorts-dom";
import { TIKTOK_FEED, TIKTOK_VIDEO } from "./test-site-pages";

const SHORT = "https://www.youtube.com/shorts/qO_k1cFiMBM";
const POST = "https://www.instagram.com/p/DaOJhJIklSi/";
const TWEET = "https://x.com/BecomingCritter/status/2042103586167955910";

async function openPage(url: string) {
  const rpcTransport = new DirectRpcTransport();
  const app = await setupSharedReadApp({ rpcTransport });
  const page = window as unknown as TestWindow;
  page.happyDOM.setURL(url);
  for (const name of [
    "Element",
    "HTMLElement",
    "HTMLButtonElement",
    "HTMLAnchorElement",
    "MutationObserver",
    "MouseEvent",
  ] as const)
    vi.stubGlobal(name, page[name]);

  const saves: SaveContentFunctionInput[] = [];
  app.cloud.setMockResponse(
    "save-content-entity",
    async (input: SaveContentFunctionInput) => {
      saves.push(input);
      return { ok: true, processingRequestId: crypto.randomUUID() };
    },
  );
  const services = setupContentScriptTestServices({
    webExtAPIs: app.webExtAPIs,
    window,
    document,
    bgModules: app.bgModules,
    runtimeConfig: createAppRuntimeConfig(),
    readSaveAccount: createPageStateAccountReader(() => app.firstUser),
  });
  await services.siteLogics.initialize();
  onTestFinished(() => services.siteLogics.cleanup());
  const rpc = vi.spyOn(rpcTransport, "call");
  return { services, saves, rpc, page };
}

// A site can handle the icon click at the button or delegate it to an
// ancestor. Its own handler may stop propagation before the document.
function clickAction(selector: string) {
  const origin = document.querySelector(selector)!;
  const button = origin.closest("button")!;
  const click = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  const received: Event[] = [];
  button.addEventListener("click", (event) => received.push(event));
  button.parentElement!.addEventListener("click", (event) => {
    received.push(event);
    if (!event.defaultPrevented) button.setAttribute("aria-pressed", "true");
    event.stopPropagation();
  });
  expect(origin.dispatchEvent(click)).toBe(true);
  expect(received).toHaveLength(2);
  expect(received[0]).toBe(click);
  expect(received[1]).toBe(click);
  expect(click.defaultPrevented).toBe(false);
  expect(button.getAttribute("aria-pressed")).toBe("true");
  return button;
}

it.each(["like", "bookmark"])(
  "lets Shorts handle the first %s before the page bridge starts saving",
  async (action) => {
    const { saves, rpc } = await openPage(SHORT);
    renderCapturedShortsDom();
    const button = clickAction(`#shorts-${action}-btn`);
    expect(rpc.mock.calls.map(([module]) => module)).not.toContain("settings");
    await vi.waitFor(() =>
      expect(saves).toMatchObject([{ data: { url: SHORT } }]),
    );
    expect(button.getAttribute("aria-pressed")).toBe("true");
  },
);

it("leaves a regular YouTube video Like to YouTube", async () => {
  const { page, saves } = await openPage(
    "https://www.youtube.com/watch?v=mzhIr7BfpI0",
  );
  document.body.innerHTML =
    '<like-button-view-model><button aria-pressed="false"><svg></svg></button></like-button-view-model>';
  clickAction("button svg");

  // YouTube can navigate to Shorts without restarting the content script.
  page.happyDOM.setURL(SHORT);
  renderCapturedShortsDom();
  clickAction("#shorts-like-btn");
  await vi.waitFor(() =>
    expect(saves).toMatchObject([{ data: { url: SHORT } }]),
  );
});

it.each(["like", "favorite"])(
  "keeps the TikTok %s click intact and saves the video",
  async (action) => {
    const { saves } = await openPage("https://www.tiktok.com/foryou");
    document.body.innerHTML = TIKTOK_FEED;
    const button = document.querySelector("button")!;
    button.dataset.e2e = `${action}-icon`;
    if (action === "favorite")
      button.setAttribute("aria-label", "Add to Favorites");
    button.innerHTML = "<svg></svg>";
    clickAction("button svg");
    await vi.waitFor(() =>
      expect(saves).toMatchObject([{ data: { url: TIKTOK_VIDEO } }]),
    );
  },
);

it.each(["Like", "Save", "Share", "Repost"])(
  "keeps the Instagram %s click intact and reports the post",
  async (action) => {
    const { services } = await openPage(POST);
    document.body.innerHTML = `<article><button><svg aria-label="${action}"></svg></button></article>`;
    const interactions: unknown[] = [];
    services.instagram.events.listen(({ interaction }) => {
      interactions.push(interaction);
    });
    clickAction("button svg");
    expect(interactions).toEqual([
      { url: POST, saveType: action.toLowerCase() },
    ]);
  },
);

it.each(["like", "bookmark", "retweet"])(
  "keeps the X %s click intact and reports the post",
  async (action) => {
    const { services } = await openPage(TWEET);
    document.body.innerHTML = `<article data-testid="tweet">
    <a href="${TWEET}"><time></time></a>
    <div data-engagement-action="${action}"><button id="action" aria-pressed="false"><svg></svg></button></div>
  </article>`;
    if (action === "retweet") {
      document.body.insertAdjacentHTML(
        "beforeend",
        '<div role="menu" aria-labelledby="action"><button role="menuitem"><svg></svg></button></div>',
      );
    }
    const interactions: unknown[] = [];
    services.twitter.events.listen(({ interaction }) => {
      interactions.push(interaction);
    });
    clickAction(action === "retweet" ? '[role="menuitem"] svg' : "button svg");
    expect(interactions).toEqual([{ url: TWEET, saveType: action }]);
  },
);
