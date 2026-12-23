// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://www.reddit.com/r/memex/"}
import { afterEach, expect, it, vi } from "vitest";
import { RedditContentScriptLogic } from "./reddit-content-script-logic";

const PERMALINK = "https://www.reddit.com/r/memex/comments/abc/post/";

afterEach(() => {
  document.body.innerHTML = "";
});

function setup() {
  const createPageFromData = vi.fn().mockResolvedValue(undefined);
  const logic = new RedditContentScriptLogic({
    document,
    bgModules: { pageInteractions: { createPageFromData } },
    redditHttp: {
      getPostDataByPermalink: async () => ({ title: "A post" }),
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
  return { logic, createPageFromData, clickBookmark };
}

it("saves a bookmarked post one time for each click while it runs", async () => {
  const { logic, createPageFromData, clickBookmark } = setup();
  await clickBookmark();
  expect(createPageFromData).not.toHaveBeenCalled();

  await logic.initialize();
  await clickBookmark();
  expect(createPageFromData.mock.calls).toEqual([
    [{ data: { title: "A post", url: PERMALINK } }],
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
