// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://www.reddit.com/r/memex/"}
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { createPageStateAccountReader } from "@/features/core/utils/save-account";
import { RedditContentScriptLogic } from "./reddit-content-script-logic";

const PERMALINK = "https://www.reddit.com/r/memex/comments/abc/post/";

afterEach(() => {
  document.body.innerHTML = "";
});

function setup(
  getPostDataByPermalink: () => Promise<unknown> = async () => ({
    title: "A post",
  }),
) {
  const createPageFromData = vi.fn().mockResolvedValue(undefined);
  const captureError = vi.fn();
  const logic = new RedditContentScriptLogic({
    document,
    readSaveAccount: createPageStateAccountReader(() => ({ id: "user-1" })),
    bgModules: {
      errorHandling: { events: { emitDetached: captureError } },
      pageInteractions: { createPageFromData },
    },
    redditHttp: {
      getPostDataByPermalink: () =>
        Effect.tryPromise({
          try: getPostDataByPermalink,
          catch: (error) => error,
        }),
    },
  } as unknown as ConstructorParameters<typeof RedditContentScriptLogic>[0]);
  document.body.innerHTML = `
    <article data-testid="reddit-post">
      <a href="${PERMALINK}">Post</a>
      <button data-testid="reddit-bookmark-button"><span>Save</span></button>
    </article>`;
  // Reddit can stop the click before it reaches the document.
  document
    .querySelector("article")!
    .addEventListener("click", (event) => event.stopPropagation());
  const clickBookmark = async () => {
    document.querySelector<HTMLElement>("button span")!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { logic, createPageFromData, captureError, clickBookmark };
}

it("saves a bookmarked post one time for each click while it runs", async () => {
  const { logic, createPageFromData, clickBookmark } = setup();
  await clickBookmark();
  expect(createPageFromData).not.toHaveBeenCalled();

  await logic.initialize();
  await clickBookmark();
  expect(createPageFromData.mock.calls).toEqual([
    [
      {
        data: { title: "A post", url: PERMALINK },
        expectedUserId: "user-1",
      },
    ],
  ]);

  await logic.cleanup();
  await clickBookmark();
  expect(createPageFromData).toHaveBeenCalledTimes(1);

  await logic.initialize();
  await clickBookmark();
  expect(createPageFromData).toHaveBeenCalledTimes(2);
  await logic.cleanup();
});

it("keeps a save that started before the stop", async () => {
  const { logic, createPageFromData, clickBookmark } = setup();
  await logic.initialize();
  const clicked = clickBookmark();
  await logic.cleanup();
  await clicked;
  expect(createPageFromData).toHaveBeenCalledTimes(1);
});

it("reports a post that Reddit does not return", async () => {
  const error = new Error("Failed to fetch reddit post data: Forbidden");
  const { logic, createPageFromData, captureError, clickBookmark } = setup(
    async () => {
      throw error;
    },
  );
  await logic.initialize();
  await clickBookmark();
  expect(createPageFromData).not.toHaveBeenCalled();
  expect(captureError).toHaveBeenCalledExactlyOnceWith({
    type: "captureError",
    error,
    options: { context: "cs-reddit-post-save", errorClass: "red" },
  });
  await logic.cleanup();
});

it("reports a save that fails after the stop", async () => {
  const { logic, createPageFromData, captureError, clickBookmark } = setup();
  const save = Promise.withResolvers<void>();
  createPageFromData.mockReturnValue(save.promise);
  await logic.initialize();
  await clickBookmark();
  await logic.cleanup();
  save.reject(new Error("Save failed"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(captureError).toHaveBeenCalledTimes(1);
});
