import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { vi } from "vitest";
import { renderCapturedShortsDom } from "@/features/youtube/ui/test-captured-shorts-dom";

// Real posts. All have recorded fixtures.
export const FACEBOOK_REEL = "https://www.facebook.com/reel/1352911250208040";
export const TIKTOK_VIDEO =
  "https://www.tiktok.com/@chrisdoesgtm/video/7603570874620382478";

export const REEL_PAGE = `
  <main>
    <div>
      <div role="button" aria-label="Like"></div>
      <div role="button" aria-label="React"></div>
    </div>
    <video></video>
  </main>`;
export const TIKTOK_FEED = `
  <article data-e2e="recommend-list-item-container">
    <div data-more-menu-item-id="7603570874620382478"></div>
    <a data-e2e="video-author-avatar" href="/@chrisdoesgtm">chrisdoesgtm</a>
    <button data-e2e="like-icon">Like</button>
  </article>`;
export const TIKTOK_MENU = `
  <div class="TUXPopover-content context-menu TUXMenu">
    <a class="link-a11y-focus" href="${TIKTOK_VIDEO}">Video</a>
  </div>`;
const REDDIT_POST =
  "https://www.reddit.com/r/Supplements/comments/1n7e3n9/largest_summary_of_supplements_for_depression/";
/** The recorded answer of Reddit for the post. */
const redditPost = readFileSync(
  resolve(
    import.meta.dirname,
    "../../../../../common/src/features/reddit/testing/post-1n7e3n9.native.json",
  ),
  "utf8",
);
const REDDIT_FEED = `
  <article data-testid="reddit-post">
    <a href="${REDDIT_POST}">Post</a>
    <button data-testid="reddit-bookmark-button"></button>
  </article>`;

const SETTINGS_READ = "memex_get_current_user_settings";

/** The sites whose script saves a post that the person likes or bookmarks. */
export const FEED_SITES = [
  {
    site: "Facebook",
    script: "facebook",
    url: FACEBOOK_REEL,
    render: () => {
      document.body.innerHTML = REEL_PAGE;
    },
    button: '[aria-label="Like"]',
    context: "cs-facebook-reel-save",
  },
  {
    site: "TikTok",
    script: "tiktok",
    url: "https://www.tiktok.com/foryou",
    render: () => {
      document.body.innerHTML = TIKTOK_FEED;
    },
    button: '[data-e2e="like-icon"]',
    context: "cs-tiktok-feed-save",
  },
  {
    site: "YouTube Shorts",
    script: "youtubeShorts",
    url: "https://www.youtube.com/shorts/qO_k1cFiMBM",
    render: () => renderCapturedShortsDom(),
    button: "#shorts-like-btn",
    context: "cs-youtube-short-save",
  },
  {
    site: "Reddit",
    script: "reddit",
    url: "https://www.reddit.com/r/Supplements/",
    render: () => {
      document.body.innerHTML = REDDIT_FEED;
    },
    button: "button",
    context: "cs-reddit-post-save",
  },
] as const;

/**
 * Holds what a script reads between the click and its save: the recorded post
 * from Reddit, or the settings from the database.
 */
export function holdReadBeforeSave(
  site: (typeof FEED_SITES)[number]["site"],
  holdNext: (path: string) => { reached: Promise<unknown>; release(): void },
): { reached: Promise<unknown>; release(): void } {
  if (site !== "Reddit") return holdNext(SETTINGS_READ);
  const reached = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<Response>();
  const { fetch } = globalThis;
  vi.stubGlobal("fetch", ((input, init) => {
    if (!String(input).startsWith("https://www.reddit.com/"))
      return fetch(input, init);
    reached.resolve();
    return answer.promise;
  }) as typeof fetch);
  return {
    reached: reached.promise,
    release: () => answer.resolve(new Response(redditPost)),
  };
}
