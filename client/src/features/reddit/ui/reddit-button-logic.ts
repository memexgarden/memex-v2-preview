import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { Logic } from "@app/common/features/core/logic/logic";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { isOnboardingRedditUrl } from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { isMemexTutorialPage } from "@/features/core/utils/memex-url-utils";
import { trackAccount } from "@/features/core/utils/track-account";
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
    const { signal } = this;
    const { globalLogic } = this.deps;
    const isSameAccount = trackAccount(() => globalLogic.state);
    await this.executeTask("load", () =>
      Effect.gen({ self: this }, function* () {
        yield* saveRedditPostEffect({
          permalink,
          saveRequest,
          deps: this.deps,
          events: this.currentInputs.events,
          isSameAccount,
        });
        if (
          !signal.aborted &&
          isSameAccount() &&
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
      }),
    );
  };
}

interface SaveRedditPostParams {
  permalink: string;
  saveRequest: { id: string; url: string };
  deps: RedditButtonLogicDeps;
  events: RedditButtonLogicProps["events"];
  isSameAccount: () => boolean;
}

/**
 * The save finishes also after the button leaves the page. Its notification
 * stays at "saving" until this operation shows the result.
 */
function saveRedditPostEffect({
  permalink,
  saveRequest,
  deps,
  events,
  isSameAccount,
}: SaveRedditPostParams): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      events.emitDetached({
        type: "showSaveNotification",
        notificationType: "reddit",
        status: "saving",
        saveRequest,
      });
      const entity = yield* savePostEntityEffect(deps, permalink);
      yield* Effect.try({
        try: () => {
          if (isSameAccount()) {
            deps.globalLogic.addContentEntitiesToCache([entity]);
          }
          events.emitDetached({
            type: "showSaveNotification",
            notificationType: "reddit",
            status: "success",
            saveRequest: { ...saveRequest, entity },
          });
          if (isSameAccount() && isOnboardingRedditUrl(permalink)) {
            events.emitDetached({
              type: "onboarding_completeSubsteps",
              substepIds: ["save-reddit-feed-post"],
            });
          }
        },
        catch: (error) => error,
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: { context: "reddit:save-post", errorClass: "yellow" },
          });
          events.emitDetached({
            type: "showSaveNotification",
            notificationType: "reddit",
            status: "error",
            saveRequest,
          });
        }),
      ),
    ),
  );
}

function savePostEntityEffect(
  {
    bgModules,
    globalLogic,
    services,
  }: Pick<RedditButtonLogicDeps, "bgModules" | "globalLogic" | "services">,
  permalink: string,
): Effect.Effect<ContentEntity, unknown> {
  const { pageInteractions } = bgModules;
  const userId = globalLogic.state.user?.id;
  const readSavedPost = () =>
    Effect.tryPromise({
      try: () =>
        pageInteractions.getContentInfoByExternalId({
          externalId: getContentIdForUrl(permalink),
        }),
      catch: (error) => error,
    });
  return Effect.gen(function* () {
    const { page } = yield* readSavedPost();
    if (page) {
      const { page: currentPage } = yield* readSavedPost();
      return (
        currentPage ?? (yield* Effect.fail(new Error("Reddit post not found")))
      );
    }
    let post: ContentEntity | null = null;
    if (
      typeof window !== "undefined" &&
      window.location.hostname.includes("reddit.com")
    ) {
      if (!hasSiteContentScriptServices(services)) {
        return yield* Effect.fail(
          new Error("The Reddit button needs the extension content script"),
        );
      }
      post = yield* services.reddit.getPostDataByPermalink(permalink);
    }
    return yield* Effect.tryPromise({
      try: () =>
        pageInteractions.createPageFromData({
          data: { ...(post as ContentEntity), url: permalink },
          ...(userId !== undefined && { expectedUserId: userId }),
        }),
      catch: (error) => error,
    });
  });
}
