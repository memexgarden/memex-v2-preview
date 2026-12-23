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
      async (event) => {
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

        const redditPost = await this.getPostDataByPermalink(permalink);

        try {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the click saves a post for the user, so the save must finish after a stop.
          await this.deps.bgModules.pageInteractions.createPageFromData({
            data: {
              ...redditPost,
              url: permalink,
            },
          });
        } catch (error) {
          console.error("Memex: Failed to save reddit post:", error);
        }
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
