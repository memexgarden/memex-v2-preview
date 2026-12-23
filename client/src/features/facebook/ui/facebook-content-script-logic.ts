import type { FacebookReelSaveType } from "@app/common/features/content-tags/types";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { Logic } from "@app/common/features/core/logic/logic";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { parseFacebookUrl } from "@app/common/features/social-media/utils/facebook-url";
import type { ContentScriptServicesDeps } from "@/features/core/live/services/content-script/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";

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
      void this.saveReel(reelUrl, "like");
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
      void this.saveReel(reelUrl, "bookmark");
      return;
    }
    this.menuReelUrl = null;
  };

  private async saveReel(
    url: string,
    saveType: FacebookReelSaveType,
  ): Promise<void> {
    const saveKey = `${saveType}:${url}`;
    if (this.pendingSaves.has(saveKey)) {
      return;
    }
    this.pendingSaves.add(saveKey);

    let saveRequest: { id: string; url: string } | undefined;
    try {
      const settings = hydrateUserSettingsFromStorage(
        await this.deps.bgModules.settings.getSettingsForSettingsRoute(),
      );
      if (
        !settings.facebookReelsIntegration.config.enabledSaveTypes.includes(
          saveType,
        )
      ) {
        return;
      }

      saveRequest = { id: generateUUID(), url };
      this.uiEvents?.emitDetached({
        type: "showSaveNotification",
        notificationType: "facebook",
        status: "saving",
        saveRequest,
      });
      const entity =
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user saves this reel, so the save must finish after a stop.
        await this.deps.bgModules.pageInteractions.saveFacebookReelFromFeed({
          url,
          saveType,
        });
      this.uiEvents?.emitDetached({
        type: "showSaveNotification",
        notificationType: "facebook",
        status: "success",
        saveRequest: { ...saveRequest, entity },
      });
    } catch (error) {
      this.uiEvents?.emitDetached({
        type: "showSaveNotification",
        notificationType: "facebook",
        status: "error",
        saveRequest,
      });
      const errorCode =
        error instanceof Error
          ? (error as Error & { errorCode?: string }).errorCode
          : undefined;
      if (
        errorCode === "INSUFFICIENT_CREDITS" ||
        errorCode === "SAVE_CONTENT_INSUFFICIENT_CREDITS"
      ) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the save finishes after a stop, so the user still sees why it failed.
        await this.deps.getServices().upgradeFlow.requestUpgradeFlow({
          source: "facebook-reel-save",
          pricingHeaderTitle: "You're out of credits",
        });
        return;
      }
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the save finishes after a stop, so its failure is still reported.
      await this.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "cs-facebook-reel-save",
          errorClass: "red",
        },
      });
    } finally {
      this.pendingSaves.delete(saveKey);
    }
  }
}
