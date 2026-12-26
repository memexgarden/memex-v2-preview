// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://x.com/memex/status/11"}
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import type { ContentScriptServicesDeps } from "@/features/core/live/services/content-script/types";
import { TwitterContentScriptLogic } from "./twitter-content-script-logic";
import { TWITTER_MAIN_WORLD_MESSAGE_SOURCE } from "../utils/network-bridge";

const TWEET_URL = "https://x.com/memex/status/11";

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function createLogic() {
  return new TwitterContentScriptLogic({
    window,
    document,
  } as unknown as ContentScriptServicesDeps);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

it("emits an interaction for each Like click while it runs", async () => {
  vi.spyOn(window, "postMessage").mockImplementation(() => {});
  document.body.innerHTML = `
    <article data-testid="tweet">
      <a href="/memex/status/11"><time>1h</time></a>
      <button data-testid="like">Like</button>
    </article>`;
  // X can stop the click before it reaches the document.
  document
    .querySelector("article")!
    .addEventListener("click", (event) => event.stopPropagation());
  const clickLike = async () => {
    document.querySelector("button")!.click();
    await settle();
  };
  const logic = createLogic();
  const saved: unknown[] = [];
  const listen = () =>
    logic.events.listen(({ interaction }) => {
      saved.push(interaction);
    });
  const like = { saveType: "like", url: TWEET_URL };

  listen();
  await clickLike();
  expect(saved).toEqual([]);

  await logic.initialize();
  await clickLike();
  expect(saved).toEqual([like]);

  await logic.cleanup();
  // A stop removes the listeners of the events, so the owner listens again.
  listen();
  await clickLike();
  expect(saved).toEqual([like]);

  await logic.initialize();
  await clickLike();
  expect(saved).toEqual([like, like]);
  await logic.cleanup();
});

it("reads the metadata messages of the page only while it runs", async () => {
  const postMessage = vi
    .spyOn(window, "postMessage")
    .mockImplementation(() => {});
  const sendTweet = (tweetId: string) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        source: window,
        origin: window.location.origin,
        data: {
          source: TWITTER_MAIN_WORLD_MESSAGE_SOURCE,
          type: "tweet-metadata",
          tweets: [{ external_id: tweetId, text: "A post" }],
        },
      }),
    );
  const logic = new TwitterContentScriptLogic({
    window,
    document,
  } as unknown as ContentScriptServicesDeps);

  await logic.initialize();
  expect(postMessage).toHaveBeenCalledTimes(1);
  sendTweet("11");
  expect(logic.getTweetMetadata("11")).toMatchObject({ external_id: "11" });

  await logic.cleanup();
  sendTweet("12");
  expect(logic.getTweetMetadata("12")).toBeNull();

  await logic.initialize();
  expect(postMessage).toHaveBeenCalledTimes(2);
  sendTweet("12");
  expect(logic.getTweetMetadata("12")).toMatchObject({ external_id: "12" });
  await logic.cleanup();
});

it("releases the wait for a post when its page leaves", async () => {
  vi.spyOn(window, "postMessage").mockImplementation(() => {});
  vi.useFakeTimers();
  const logic = new TwitterContentScriptLogic({
    window,
    document,
  } as unknown as ContentScriptServicesDeps);
  const page = new AbortController();
  const wait = Effect.runPromiseExit(logic.waitForTweetMetadata("11"), {
    signal: page.signal,
  });
  expect(vi.getTimerCount()).toBe(1);

  page.abort();
  await wait;

  expect(vi.getTimerCount()).toBe(0);
});

it("fails and releases the wait when the page rejects the request", async () => {
  const failure = new DOMException("Invalid target origin", "SyntaxError");
  vi.spyOn(window, "postMessage").mockImplementation(() => {
    throw failure;
  });
  vi.useFakeTimers();
  const logic = new TwitterContentScriptLogic({
    window,
    document,
  } as unknown as ContentScriptServicesDeps);

  await expect(
    Effect.runPromise(Effect.flip(logic.waitForTweetMetadata("11"))),
  ).resolves.toBe(failure);
  expect(vi.getTimerCount()).toBe(0);
});

// Recorded X post from site-script-saves.unit.test.ts.
const POST = "https://x.com/BecomingCritter/status/2042103586167955910";

async function openRetweet() {
  vi.useFakeTimers();
  vi.spyOn(window, "postMessage").mockImplementation(() => {});
  document.body.innerHTML = `
    <article>
      <a href="${POST}"><time></time></a>
      <button data-testid="retweet"></button>
    </article>`;
  const logic = createLogic();
  await logic.initialize();
  const saved: string[] = [];
  const listen = (urls = saved) =>
    logic.events.listen(async ({ interaction, isOneClickRepost }) => {
      if (isOneClickRepost && !(await isOneClickRepost)) return;
      urls.push(interaction.url);
    });
  listen();
  const retweet = document.querySelector("button")!;
  retweet.click();
  const confirm = document.createElement("button");
  confirm.dataset.testid = "retweetConfirmConfirmButton";
  return { logic, listen, saved, retweet, confirm };
}

it.each([true, false])(
  "settles the original listener before restart with menu visible: %s",
  async (menuVisible) => {
    const { logic, listen, saved, retweet, confirm } = await openRetweet();
    if (menuVisible) document.body.append(confirm);
    const cleanup = logic.cleanup();
    document.body.replaceChildren();
    const reads = vi.spyOn(document, "querySelector");
    await cleanup;
    expect(vi.getTimerCount()).toBe(0);
    await logic.initialize();
    const next: string[] = [];
    listen(next);
    await vi.runAllTimersAsync();
    expect(saved).toEqual(menuVisible ? [] : [POST]);
    expect(next).toEqual([]);
    expect(reads).not.toHaveBeenCalled();

    document.body.append(retweet.closest("article")!, confirm);
    retweet.click();
    await vi.runAllTimersAsync();
    expect(next).toEqual([]);
    confirm.click();
    await vi.runAllTimersAsync();
    expect(next).toEqual([POST]);
    await logic.cleanup();
  },
);

it("forgets the open menu's post when the page restarts", async () => {
  const { logic, listen, saved, confirm } = await openRetweet();
  document.body.append(confirm);
  await vi.runAllTimersAsync();
  await logic.cleanup();
  await logic.initialize();
  listen();
  confirm.click();
  await vi.runAllTimersAsync();
  expect(saved).toEqual([window.location.href]);
  await logic.cleanup();
});

it("submits an early confirmation once even if the menu closes before the timer fires", async () => {
  const { logic, saved, confirm } = await openRetweet();
  document.body.append(confirm);
  confirm.click();
  confirm.remove();
  await vi.runAllTimersAsync();
  expect(saved).toEqual([POST]);
  await logic.cleanup();
});

it("saves a retweet without a confirmation menu", async () => {
  const { logic, saved } = await openRetweet();
  await vi.runAllTimersAsync();
  expect(saved).toEqual([POST]);
  await logic.cleanup();
});
