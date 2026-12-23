import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { Logic } from "@app/common/features/core/logic/logic";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { isOnboardingRedditUrl } from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { isMemexTutorialPage } from "@/features/core/utils/memex-url-utils";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { hasSiteContentScriptServices } from "@/features/core/live/services/content-script/site-services";

const REDDIT_ORIGIN = "https://www.reddit.com";

function ensureAbsoluteRedditPermalink(permalink: string): string {
  try {
    return new URL(permalink, REDDIT_ORIGIN).toString();
  } catch {
    return permalink;
  }
}

export interface RedditButtonLogicState {
  loadState: TaskState;
  loadError: string | null;
}

interface RedditButtonLogicDependencies extends ExtUIContextType {
  permalink: string;
}

export type RedditButtonLogicDeps = Pick<
  RedditButtonLogicDependencies,
  "services" | "globalLogic" | "bgModules" | "storage"
>;
export type RedditButtonLogicProps = Omit<
  RedditButtonLogicDependencies,
  keyof RedditButtonLogicDeps | "globalState"
>;

export class RedditButtonLogic extends Logic<
  RedditButtonLogicDeps & { initialInputs: RedditButtonLogicProps },
  RedditButtonLogicState
> {
  constructor(
    deps: RedditButtonLogicDeps & { initialInputs: RedditButtonLogicProps },
  ) {
    super({
      deps,
      initialState: {
        loadState: "pristine",
        loadError: null,
      },
    });
  }

  savePostViaInteraction = async () => {
    const permalink = ensureAbsoluteRedditPermalink(
      this.currentInputs.permalink,
    );
    const saveRequest = { id: generateUUID(), url: permalink };
    const signal = this.signal;
    // oxlint-disable-next-line stack/effect-factory -- this refactor only added a signal check to an existing Promise operation. Follow-up: memex-ey6t.
    await this.executeTask("load", async () => {
      try {
        this.currentInputs.events.emitDetached({
          type: "showSaveNotification",
          notificationType: "reddit",
          status: "saving",
          saveRequest,
        });
        let entity: ContentEntity;
        const externalId = getContentIdForUrl(permalink);
        const result =
          await this.deps.bgModules.pageInteractions.getContentInfoByExternalId(
            { externalId },
          );

        entity = result.page as ContentEntity;

        if (
          typeof window !== "undefined" &&
          window.location.hostname.includes("reddit.com") &&
          !result.page
        ) {
          const { services } = this.deps;
          if (!hasSiteContentScriptServices(services)) {
            throw new Error(
              "The Reddit button needs the extension content script",
            );
          }
          entity = await services.reddit.getPostDataByPermalink(permalink);
          entity =
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user saved this post, so the save finishes after the button leaves the page.
            await this.deps.bgModules.pageInteractions.createPageFromData({
              data: {
                ...entity,
                url: permalink,
              },
            });
        } else if (result.page) {
          const externalId = getContentIdForUrl(permalink);
          const result =
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the save notification stays at "saving" until this read of the user's save ends.
            await this.deps.bgModules.pageInteractions.getContentInfoByExternalId(
              { externalId },
            );
          if (!result.page) {
            throw new Error("Reddit post not found");
          }
          entity = result.page;
        } else {
          entity =
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user saved this post, so the save finishes after the button leaves the page.
            await this.deps.bgModules.pageInteractions.createPageFromData({
              data: {
                ...entity,
                url: permalink,
              },
            });
        }

        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the save finished, so the other parts of the page show the post as saved without this button.
        this.deps.globalLogic.addContentEntitiesToCache([entity]);
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the save notification stays at "saving" until this event ends it.
        this.currentInputs.events.emitDetached({
          type: "showSaveNotification",
          notificationType: "reddit",
          status: "success",
          saveRequest: { ...saveRequest, entity },
        });

        if (isOnboardingRedditUrl(permalink)) {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the finished save completes the onboarding step of the user.
          this.currentInputs.events.emitDetached({
            type: "onboarding_completeSubsteps",
            substepIds: ["save-reddit-feed-post"],
          });
        }

        if (
          !signal.aborted &&
          typeof window !== "undefined" &&
          (window.location.hostname.includes("memex.garden") ||
            window.location.pathname.includes("/dashboard") ||
            isMemexTutorialPage(window.location.href))
        ) {
          this.currentInputs.events.emitDetached({
            type: "sidebarOpen",
            tab: "search",
            forceOpen: true,
          });
        }
      } catch (err) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the save of the user runs after cleanup, so its failure is still reported.
        this.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error: err,
          options: {
            context: "reddit:save-post",
            errorClass: "yellow",
          },
        });
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the save notification stays at "saving" until this event shows the failure.
        this.currentInputs.events.emitDetached({
          type: "showSaveNotification",
          notificationType: "reddit",
          status: "error",
          saveRequest,
        });
        throw err;
      }
    });
  };
}
