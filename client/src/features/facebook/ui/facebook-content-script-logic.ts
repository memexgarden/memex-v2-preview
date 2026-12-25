import { Effect } from "effect";
import type { FacebookReelSaveType } from "@app/common/features/content-tags/types";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { Logic } from "@app/common/features/core/logic/logic";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { parseFacebookUrl } from "@app/common/features/social-media/utils/facebook-url";
import type { ContentScriptServicesDeps } from "@/features/core/live/services/content-script/types";
import { isAccountChangedError } from "@/features/core/utils/require-current-account";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { reportFeedSaveFailureEffect } from "@/features/social-media/utils/report-feed-save-failure";

const LIKE_SELECTOR = '[role="button"][aria-label="Like"]';
const REACT_SELECTOR = '[role="button"][aria-label="React"]';
const MORE_OPTIONS_SELECTOR = '[role="button"][aria-label="More options"]';

export class FacebookContentScriptLogic extends Logic<
  ContentScriptServicesDeps,
  Record<string, never>
> {
  private uiEvents?: EventEmitter<ExtUIEvent>;
  private pendingSaves = new Set<string>();
  private menuReelUrl: string | null = null;

  constructor(deps: ContentScriptServicesDeps) {
    super({ deps, initialState: {} });
  }

  protected override async onInitialize(): Promise<void> {
    this.menuReelUrl = null;
    const hostname = this.deps.window.location.hostname;
    if (hostname === "facebook.com" || hostname.endsWith(".facebook.com")) {
      this.deps.document.addEventListener("click", this.handleClick, {
        capture: true,
        signal: this.signal,
      });
    }
  }

  attachEvents(events: EventEmitter<ExtUIEvent>): void {
    this.uiEvents = events;
  }

  private getCurrentReelUrl(): string | null {
    const parsed = parseFacebookUrl(this.deps.window.location.href);
    return parsed?.type === "reel" && /^\d+$/.test(parsed.videoId)
      ? `https://www.facebook.com/reel/${parsed.videoId}`
      : null;
  }

  private isReelLikeButton(action: Element): boolean {
    // Reel Like and React share a controls group; comment Likes do not.
    for (
      let parent = action.parentElement;
      parent && parent !== this.deps.document.body;
      parent = parent.parentElement
    ) {
      if (parent.querySelector("video")) {
        return false;
      }
      if (parent.querySelector(REACT_SELECTOR)) {
        return true;
      }
    }
    return false;
  }

  private isReelMenuButton(action: Element): boolean {
    for (
      let parent = action.parentElement;
      parent && parent !== this.deps.document.body;
      parent = parent.parentElement
    ) {
      if (
        parent.querySelector("video") &&
        parent.querySelector(REACT_SELECTOR)
      ) {
        return true;
      }
    }
    return false;
  }

  private handleClick = (event: MouseEvent): void => {
    if (!(event.target instanceof Element)) {
      return;
    }

    const reelUrl = this.getCurrentReelUrl();
    if (!reelUrl) {
      this.menuReelUrl = null;
      return;
    }

    const moreOptions = event.target.closest(MORE_OPTIONS_SELECTOR);
    if (moreOptions) {
      this.menuReelUrl =
        moreOptions.getAttribute("aria-expanded") !== "true" &&
        this.isReelMenuButton(moreOptions)
          ? reelUrl
          : null;
      return;
    }

    const like = event.target.closest(LIKE_SELECTOR);
    if (
      like &&
      like.getAttribute("aria-pressed") !== "true" &&
      like.getAttribute("aria-disabled") !== "true" &&
      this.isReelLikeButton(like)
    ) {
      this.startSave(reelUrl, "like");
      return;
    }

    const menuItem = event.target.closest('[role="menuitem"]');
    const menuLabels = menuItem
      ? [
          menuItem.getAttribute("aria-label"),
          ...Array.from(
            menuItem.querySelectorAll("span"),
            (span) => span.textContent,
          ),
        ]
      : [];
    if (
      menuItem &&
      this.menuReelUrl === reelUrl &&
      menuItem.getAttribute("aria-disabled") !== "true" &&
      menuLabels.some((label) =>
        /^Save (reel|video)$/i.test(label?.trim() ?? ""),
      )
    ) {
      this.menuReelUrl = null;
      this.startSave(reelUrl, "bookmark");
      return;
    }
    this.menuReelUrl = null;
  };

  private startSave(url: string, saveType: FacebookReelSaveType): void {
    const saveKey = `${saveType}:${url}`;
    if (this.pendingSaves.has(saveKey)) {
      return;
    }
    this.pendingSaves.add(saveKey);
    void runBoundaryEffect(
      this.saveReelEffect(url, saveType).pipe(
        Effect.ensuring(Effect.sync(() => this.pendingSaves.delete(saveKey))),
      ),
    );
  }

  /** The save and its result finish also after the script stops. */
  private saveReelEffect(
    url: string,
    saveType: FacebookReelSaveType,
  ): Effect.Effect<void> {
    let saveRequest: { id: string; url: string } | undefined;
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const account = yield* this.deps.readSaveAccount();
        const storedSettings = yield* Effect.tryPromise({
          try: () => this.deps.bgModules.settings.getSettingsForSettingsRoute(),
          catch: (error) => error,
        });
        const settings = yield* Effect.try({
          try: () => hydrateUserSettingsFromStorage(storedSettings),
          catch: (error) => error,
        });
        if (
          !settings.facebookReelsIntegration.config.enabledSaveTypes.includes(
            saveType,
          )
        ) {
          return;
        }
        yield* account.requireSame();

        const pendingRequest = { id: generateUUID(), url };
        saveRequest = pendingRequest;
        this.uiEvents?.emitDetached({
          type: "showSaveNotification",
          notificationType: "facebook",
          status: "saving",
          saveRequest: pendingRequest,
        });
        const entity = yield* Effect.tryPromise({
          try: () =>
            this.deps.bgModules.pageInteractions.saveFacebookReelFromFeed({
              url,
              saveType,
              expectedUserId: account.userId,
            }),
          catch: (error) => error,
        });
        this.uiEvents?.emitDetached({
          type: "showSaveNotification",
          notificationType: "facebook",
          status: "success",
          saveRequest: { ...pendingRequest, entity },
        });
      }).pipe(
        Effect.catch((error) => {
          // The next account does not see a failure of this one.
          if (saveRequest || !isAccountChangedError(error)) {
            this.uiEvents?.emitDetached({
              type: "showSaveNotification",
              notificationType: "facebook",
              status: "error",
              saveRequest,
            });
          }
          return reportFeedSaveFailureEffect({
            error,
            context: "cs-facebook-reel-save",
            upgrade: { source: "facebook-reel-save" },
            deps: this.deps,
          });
        }),
      ),
    );
  }
}
