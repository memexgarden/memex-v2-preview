import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { RedditHttpService } from "./reddit-http-service";

it("asks Reddit for the post of a link and cancels the request of a stopped caller", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise(() => {}));
  const owner = new AbortController();
  const stopped = expect(
    Effect.runPromise(
      new RedditHttpService({ fetch }).getPostDataByPermalink(
        "https://www.reddit.com/r/memex/comments/abc/post/",
      ),
      { signal: owner.signal },
    ),
  ).rejects.toThrow();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe(
    "https://www.reddit.com/r/memex/comments/abc/post.json?sr_detail=1",
  );
  owner.abort();
  await stopped;
  expect(init?.signal?.aborted).toBe(true);
});
