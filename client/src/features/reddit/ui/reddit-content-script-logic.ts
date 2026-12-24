import { Effect } from "effect";
import type { ContentScriptServicesDeps } from "@/features/core/live/services/content-script/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { RedditContentEntity } from "@app/common/features/page-interactions/types";
import type { RedditHttpServiceInterface } from "../types";
import { isMemexUrl } from "@/features/core/utils/memex-url-utils";

type RedditContentScriptLogicDeps = Pick<
  ContentScriptServicesDeps,
  "document" | "bgModules"
> & { redditHttp: RedditHttpServiceInterface };

export class RedditContentScriptLogic extends Logic<
  RedditContentScriptLogicDeps,
  Record<string, never>
> {
  constructor(deps: RedditContentScriptLogicDeps) {
    super({ deps, initialState: {} });
  }

  protected override async onInitialize(): Promise<void> {
    // Continue if the full URL contains `reddit.com` or is a Memex URL.
    const url = window.location.href;
    const isReddit = url.includes("reddit.com");
    const isMemex = isMemexUrl(url);

    if (!isReddit && !isMemex) {
      return;
    }

    this.deps.document.addEventListener(
      "click",
      (event) => {
        const target = event.target as HTMLElement;
        const button = target.closest(
          'button[data-testid*="reddit-bookmark"]',
        ) as HTMLElement;
        if (!button) {
          return;
        }

        const post = target.closest('[data-testid="reddit-post"]');
        if (!post) {
          return;
        }

        const statusLink = post.querySelector('a[href*="/comments/"]');
        const permalink = (statusLink as HTMLAnchorElement)?.href;

        if (!permalink) {
          return;
        }

        void Effect.runPromise(savePostEffect(permalink, this.deps));
      },
      { capture: true, signal: this.signal },
    );
  }

  async getPostData(postId: string): Promise<RedditContentEntity> {
    return this.deps.redditHttp.getPostData(postId);
  }

  async getPostDataByPermalink(
    permalink: string,
  ): Promise<RedditContentEntity> {
    return this.deps.redditHttp.getPostDataByPermalink(permalink);
  }
}

/** The click saves a post for the user, so the save and its failure report finish also after a stop. */
function savePostEffect(
  permalink: string,
  { bgModules, redditHttp }: RedditContentScriptLogicDeps,
): Effect.Effect<void> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const post = yield* Effect.tryPromise({
        try: () => redditHttp.getPostDataByPermalink(permalink),
        catch: (error) => error,
      });
      yield* Effect.tryPromise({
        try: () =>
          bgModules.pageInteractions.createPageFromData({
            data: { ...post, url: permalink },
          }),
        catch: (error) => error,
      });
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: { context: "cs-reddit-post-save", errorClass: "red" },
          }),
        ),
      ),
    ),
  );
}
