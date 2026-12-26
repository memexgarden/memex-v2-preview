import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { ContentScriptServicesDeps } from "@/features/core/live/services/content-script/types";
import { getTweetUrlFromElement } from "@/features/social-media/utils/extract-twitter-metadata";
import { getTweetIdFromUrl } from "@app/common/features/social-media/utils/twitter-url";
import {
  isMemexTutorialPage,
  isMemexUrl,
} from "@/features/core/utils/memex-url-utils";
import type { TwitterSaveType } from "@app/common/features/content-tags/types";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { Logic } from "@app/common/features/core/logic/logic";
import { isUrlOnDomain } from "@app/common/features/core/utils/url-utils/url-host";
import {
  parseTwitterMetadataMessage,
  TWITTER_ISOLATED_WORLD_MESSAGE_SOURCE,
  type TwitterPageTweetMetadata,
} from "../utils/network-bridge";

export interface TwitterContentScriptInteractionEvent {
  type: "interaction";
  /** A retweet button can open a menu instead of submitting the repost. */
  isOneClickRepost?: Promise<boolean>;
  interaction: {
    url: string;
    saveType: TwitterSaveType;
  };
}

const RETWEET_CONFIRMATION_SELECTOR = [
  '[data-testid="retweetConfirm"]',
  '[data-testid="retweetConfirmConfirmButton"]',
  '[data-testid="repostDropdownRepostBtn"]',
].join(", ");

const INTERACTION_TEST_IDS = [
  "like",
  "bookmark",
  "retweet",
  "retweetConfirm",
  "retweetConfirmConfirmButton",
  "repostDropdownRepostBtn",
  "unlike",
  "removeBookmark",
  "unretweet",
  "unretweetConfirm",
];

// X dropped data-testid from post actions (Dec 2026). Each action now sits in
// a wrapper with data-engagement-action="<action>", and its button carries
// aria-pressed="true" when the action is already on. Click listeners run in
// the capture phase, before X toggles the button, so a pressed button means
// the click undoes the action.
const INTERACTION_BY_ENGAGEMENT_ACTION: Record<
  string,
  { on: string; off: string }
> = {
  like: { on: "like", off: "unlike" },
  bookmark: { on: "bookmark", off: "removeBookmark" },
};

/** Only a click on the action's button counts, never one on its wrapper. */
function getEngagementInteraction(target: HTMLElement): {
  element: HTMLElement;
  interaction: string;
} | null {
  const button = target.closest<HTMLElement>('button, [role="button"]');
  const container = button?.closest<HTMLElement>("[data-engagement-action]");
  if (!button || !container) {
    return null;
  }
  const mapping =
    INTERACTION_BY_ENGAGEMENT_ACTION[
      container.getAttribute("data-engagement-action") ?? ""
    ];
  if (!mapping) {
    return null;
  }
  return {
    element: button,
    interaction:
      button.getAttribute("aria-pressed") === "true" ? mapping.off : mapping.on,
  };
}

/**
 * X's repost button only opens a menu (outside the post, role="menu",
 * labelled by that button) whose first item reposts and whose second quotes.
 * The items carry only their translated text, so the first item counts.
 * Returns the repost button when the click confirms a repost.
 */
function getRepostConfirmTrigger(target: HTMLElement): HTMLElement | null {
  const item = target.closest<HTMLElement>('[role="menuitem"]');
  const menu = item?.closest<HTMLElement>('[role="menu"]');
  const triggerId = menu?.getAttribute("aria-labelledby");
  const trigger = triggerId
    ? target.ownerDocument.getElementById(triggerId)
    : null;
  if (
    !item ||
    !menu ||
    !trigger?.closest('[data-engagement-action="retweet"]') ||
    trigger.getAttribute("aria-pressed") === "true" ||
    menu.querySelector('[role="menuitem"]') !== item
  ) {
    return null;
  }
  return trigger;
}

export class TwitterContentScriptLogic extends Logic<
  ContentScriptServicesDeps,
  Record<string, never>,
  TwitterContentScriptInteractionEvent
> {
  readonly metadataEvents = new EventEmitter<TwitterPageTweetMetadata>();
  private pendingRetweet: {
    tweetUrl: string | null;
    confirmed: boolean;
  } | null = null;
  private tweetMetadataById = new Map<string, TwitterPageTweetMetadata>();

  constructor(deps: ContentScriptServicesDeps) {
    super({ deps, initialState: {} });
  }

  private resolveInteractionFromTarget(target: HTMLElement): {
    saveType: TwitterSaveType;
    tweetUrl: string | null;
    checkMenu?: boolean;
  } | null {
    const repostTrigger = getRepostConfirmTrigger(target);
    if (repostTrigger) {
      return {
        saveType: "retweet",
        tweetUrl: getTweetUrlFromElement(repostTrigger),
      };
    }

    const testIdElement = target.closest<HTMLElement>(
      INTERACTION_TEST_IDS.map((id) => `[data-testid="${id}"]`).join(", "),
    );
    const engagement = testIdElement ? null : getEngagementInteraction(target);
    const interactionElement = testIdElement ?? engagement?.element;
    const testId = testIdElement
      ? testIdElement.getAttribute("data-testid")
      : (engagement?.interaction ?? null);

    if (!interactionElement || !testId) {
      return null;
    }

    if (testId === "like") {
      return {
        saveType: "like",
        tweetUrl: getTweetUrlFromElement(interactionElement),
      };
    }
    if (testId === "bookmark") {
      return {
        saveType: "bookmark",
        tweetUrl: getTweetUrlFromElement(interactionElement),
      };
    }
    if (testId === "retweet") {
      return {
        saveType: "retweet",
        tweetUrl: getTweetUrlFromElement(interactionElement),
        checkMenu: true,
      };
    }
    if (testId === "retweetConfirm") {
      return {
        saveType: "retweet",
        tweetUrl:
          getTweetUrlFromElement(interactionElement) ??
          this.pendingRetweet?.tweetUrl ??
          null,
      };
    }
    if (
      testId === "retweetConfirmConfirmButton" ||
      testId === "repostDropdownRepostBtn"
    ) {
      return {
        saveType: "retweet",
        tweetUrl: this.pendingRetweet?.tweetUrl ?? window.location.href,
      };
    }

    if (
      testId === "unlike" ||
      testId === "removeBookmark" ||
      testId === "unretweet" ||
      testId === "unretweetConfirm"
    ) {
      this.pendingRetweet = null;
    }

    return null;
  }

  private checkRetweetMenu(tweetUrl: string | null): Effect.Effect<boolean> {
    return Effect.callback<boolean>((resume) => {
      const { signal } = this;
      const pending = { tweetUrl, confirmed: false };
      this.pendingRetweet = pending;
      const stop = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", decide);
      };
      const decide = () => {
        stop();
        const submitted =
          !pending.confirmed &&
          !this.deps.document.querySelector(RETWEET_CONFIRMATION_SELECTOR);
        if (submitted && this.pendingRetweet === pending)
          this.pendingRetweet = null;
        resume(Effect.succeed(submitted));
      };
      // X opens the menu after capture. On teardown this is the last chance
      // to check the original page before another run replaces it.
      const timer = setTimeout(decide, 0);
      signal.addEventListener("abort", decide, { once: true });
      return Effect.sync(stop);
    });
  }

  protected override async onInitialize(): Promise<void> {
    const url = window.location.href;
    const isTwitter = isUrlOnDomain(url, ["twitter.com", "x.com"]);
    const isMemex = isMemexUrl(url) || isMemexTutorialPage(url);

    if (!isTwitter && !isMemex) {
      return;
    }

    if (isTwitter) {
      this.setupTweetMetadataBridge();
    }

    const { signal } = this;
    this.registerCleanup(() => {
      this.pendingRetweet = null;
    });
    this.deps.document.addEventListener(
      "click",
      async (event) => {
        const target = event.target as HTMLElement;
        const interaction = this.resolveInteractionFromTarget(target);
        if (!interaction) {
          return;
        }

        const tweetUrl = interaction.tweetUrl;
        const isOneClickRepost = interaction.checkMenu
          ? runBoundaryEffect(this.checkRetweetMenu(tweetUrl))
          : undefined;
        if (!isOneClickRepost) {
          if (interaction.saveType === "retweet" && this.pendingRetweet) {
            this.pendingRetweet.confirmed = true;
          }
          this.pendingRetweet = null;
        }

        if (!tweetUrl) {
          if (isOneClickRepost && !(await isOneClickRepost)) return;
          throw new Error("Could not find tweet url");
        }

        this.events.emitDetached({
          type: "interaction",
          isOneClickRepost,
          interaction: {
            url: tweetUrl,
            saveType: interaction.saveType,
          },
        });
      },
      { capture: true, passive: true, signal },
    );
  }

  private setupTweetMetadataBridge(): void {
    const readMetadataMessage = (event: MessageEvent): void => {
      if (
        event.source !== this.deps.window ||
        event.origin !== this.deps.window.location.origin
      ) {
        return;
      }

      const message = parseTwitterMetadataMessage(event.data);
      if (!message) {
        return;
      }

      for (const tweet of message.tweets) {
        this.tweetMetadataById.set(tweet.external_id, tweet);
        this.metadataEvents.emitDetached(tweet);
      }
    };
    this.deps.window.addEventListener("message", readMetadataMessage, {
      signal: this.signal,
    });

    const tweetId = getTweetIdFromUrl(this.deps.window.location.href);
    if (tweetId) {
      this.requestTweetMetadata(tweetId);
    }
  }

  getTweetMetadata(tweetId: string): TwitterPageTweetMetadata | null {
    return this.tweetMetadataById.get(tweetId) ?? null;
  }

  requestTweetMetadata(tweetId: string): void {
    this.deps.window.postMessage(
      {
        source: TWITTER_ISOLATED_WORLD_MESSAGE_SOURCE,
        type: "request-tweet-metadata",
        tweetId,
      },
      this.deps.window.location.origin,
    );
  }

  /** The caller's interruption releases the listener and the timer. */
  waitForTweetMetadata(
    tweetId: string,
    timeoutMs = 5_000,
  ): Effect.Effect<TwitterPageTweetMetadata | null, unknown> {
    return Effect.callback((resume) => {
      const cachedMetadata = this.getTweetMetadata(tweetId);
      if (cachedMetadata) {
        resume(Effect.succeed(cachedMetadata));
        return;
      }

      const unsubscribe = this.metadataEvents.listen((metadata) => {
        if (metadata.external_id !== tweetId) {
          return;
        }
        stop();
        resume(Effect.succeed(metadata));
      });
      const timeout = setTimeout(() => {
        stop();
        resume(Effect.succeed(this.getTweetMetadata(tweetId)));
      }, timeoutMs);
      const stop = () => {
        unsubscribe();
        clearTimeout(timeout);
      };

      try {
        this.requestTweetMetadata(tweetId);
      } catch (error) {
        stop();
        resume(Effect.fail(error));
        return;
      }
      return Effect.sync(stop);
    });
  }
}
