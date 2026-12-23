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
  const logic = new TwitterContentScriptLogic({
    window,
    document,
  } as unknown as ContentScriptServicesDeps);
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
