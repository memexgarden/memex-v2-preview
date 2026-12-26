import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { TikTokSaveType } from "@app/common/features/content-tags/types";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import {
  getTikTokProfileHandleFromUrl,
  getTikTokVideoIdFromUrl,
} from "@app/common/features/social-media/utils/tiktok-url";
import { ICON_EXT_PATH_REGISTRY } from "@/features/icons/utils/constants";
import type { ContentScriptServicesDeps } from "@/features/core/live/services/content-script/types";
import { isAccountChangedError } from "@/features/core/utils/require-current-account";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { reportFeedSaveFailureEffect } from "@/features/social-media/utils/report-feed-save-failure";
import { isTikTokHost } from "../utils/content-script-host";

const TIKTOK_HOSTNAME = "www.tiktok.com";
const MENU_SELECTOR = "div.TUXPopover-content.context-menu.TUXMenu";
const POPOVER_SELECTOR = ".TUXPopover-popover";
const MENU_ITEM_CLASS = "memex-tiktok-save-menu-item";
const VIDEO_LINK_SELECTOR = 'a.link-a11y-focus[href*="/video/"]';
const FEED_ACTION_SELECTOR =
  '[data-e2e="like-icon"], [data-e2e="favorite-icon"]';
const FEED_CARD_SELECTOR = '[data-e2e="recommend-list-item-container"]';
const DEFAULT_BUTTON_LABEL = "Save to Memex";
const LOADING_BUTTON_LABEL = "Saving...";
const SUCCESS_BUTTON_LABEL = "Saved to Memex";
const ERROR_BUTTON_LABEL = "Error";
const LOADING_SPINNER_SIZE_PX = 20;
// The spinner sits in TikTok's page, which has no Memex token variables, so it
// uses CSS system colours.
const LOADING_SPINNER_BORDER_COLOR = "GrayText";
const LOADING_SPINNER_ACTIVE_COLOR = "CanvasText";

export class TikTokContentScriptLogic extends Logic<
  ContentScriptServicesDeps,
  Record<string, never>
> {
  private uiEvents?: EventEmitter<ExtUIEvent>;
  private memexLogoUrl: string;
  private checkIconUrl: string;
  private warningIconUrl: string;
  private pendingFeedSaves = new Set<string>();

  constructor(deps: ContentScriptServicesDeps) {
    super({ deps, initialState: {} });
    this.memexLogoUrl = this.deps.webExtAPIs.runtime.getURL(
      ICON_EXT_PATH_REGISTRY.memexLogo ?? "",
    );
    this.checkIconUrl = this.deps.webExtAPIs.runtime.getURL(
      "/public/files/icons/check.svg",
    );
    this.warningIconUrl = this.deps.webExtAPIs.runtime.getURL(
      "/public/files/icons/alertRound.svg",
    );
  }

  attachEvents(events: EventEmitter<ExtUIEvent>): void {
    this.uiEvents = events;
  }

  protected override async onInitialize(): Promise<void> {
    if (!this.shouldRun()) {
      return;
    }

    const { signal } = this;
    this.deps.document.addEventListener("click", this.handleFeedClick, {
      capture: true,
      passive: true,
      signal,
    });

    if (this.deps.document.body) {
      this.startMenuInjection();
      return;
    }

    this.deps.document.addEventListener(
      "DOMContentLoaded",
      this.startMenuInjection,
      { once: true, signal },
    );
  }

  private startMenuInjection = (): void => {
    this.injectIntoMenus(this.deps.document);
    this.setupMutationObserver();
  };

  private shouldRun(): boolean {
    return isTikTokHost(window.location);
  }

  private handleFeedClick = (event: MouseEvent): void => {
    if (!(event.target instanceof Element)) {
      return;
    }

    const action = event.target.closest(FEED_ACTION_SELECTOR);
    const card = action?.closest(FEED_CARD_SELECTOR);
    if (!action || !card || action.getAttribute("aria-pressed") === "true") {
      return;
    }

    if (
      action.getAttribute("data-e2e") === "favorite-icon" &&
      !/^Add to Favou?rites\b/i.test(action.getAttribute("aria-label") ?? "")
    ) {
      return;
    }

    const videoId = card
      .querySelector("[data-more-menu-item-id]")
      ?.getAttribute("data-more-menu-item-id");
    const authorHref = card
      .querySelector('a[data-e2e="video-author-avatar"]')
      ?.getAttribute("href");
    const author = authorHref
      ? getTikTokProfileHandleFromUrl(authorHref)
      : undefined;

    this.startFeedSave(
      videoId && /^\d+$/.test(videoId) && author
        ? `https://${TIKTOK_HOSTNAME}/@${author}/video/${videoId}`
        : null,
      action.getAttribute("data-e2e") === "like-icon" ? "like" : "bookmark",
    );
  };

  private startFeedSave(
    videoUrl: string | null,
    saveType: TikTokSaveType,
  ): void {
    const saveKey = videoUrl ? `${saveType}:${videoUrl}` : null;
    if (saveKey && this.pendingFeedSaves.has(saveKey)) {
      return;
    }
    if (saveKey) {
      this.pendingFeedSaves.add(saveKey);
    }
    void runBoundaryEffect(
      this.saveFeedVideoEffect(videoUrl, saveType).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (saveKey) {
              this.pendingFeedSaves.delete(saveKey);
            }
          }),
        ),
      ),
    );
  }

  /** The save and its result finish also after the script stops. */
  private saveFeedVideoEffect(
    videoUrl: string | null,
    saveType: TikTokSaveType,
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
          !settings.tiktokIntegration.config.enabledSaveTypes.includes(saveType)
        ) {
          return;
        }
        yield* account.requireSame();

        if (!videoUrl) {
          return yield* Effect.fail(
            new Error("Could not find TikTok video URL from feed card"),
          );
        }

        const pendingRequest = { id: generateUUID(), url: videoUrl };
        saveRequest = pendingRequest;
        this.uiEvents?.emitDetached({
          type: "showSaveNotification",
          notificationType: "tiktok",
          status: "saving",
          saveRequest: pendingRequest,
        });
        const receipt = yield* Effect.tryPromise({
          try: () =>
            this.deps.bgModules.pageInteractions.saveTikTokFromFeed({
              url: videoUrl,
              saveType,
              expectedUserId: account.userId,
            }),
          catch: (error) => error,
        });
        this.uiEvents?.emitDetached({
          type: "showSaveNotification",
          notificationType: "tiktok",
          status: "success",
          saveRequest: {
            ...pendingRequest,
            processingRequestId: receipt.processingRequestId,
          },
        });
        // A slow onboarding update must not hold back the next save.
        yield* Effect.forkDetach(
          trackTikTokOnboardingSaveEffect({ videoUrl, deps: this.deps }),
        );
      }).pipe(
        Effect.catch((error) => {
          // The next account does not see a failure of this one.
          if (saveRequest || !isAccountChangedError(error)) {
            this.uiEvents?.emitDetached({
              type: "showSaveNotification",
              notificationType: "tiktok",
              status: "error",
              saveRequest,
            });
          }
          return this.reportSaveFailureEffect(error, "tiktok-feed-save");
        }),
      ),
    );
  }

  private setupMutationObserver() {
    if (!this.deps.document.body) {
      return;
    }

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        mutation.addedNodes.forEach((node) => {
          this.injectIntoMenus(node);
        });
      }
    });

    observer.observe(this.deps.document.body, {
      childList: true,
      subtree: true,
    });
    // The abort disconnects at once, before later changes of the page.
    this.signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  }

  private injectIntoMenus(root: ParentNode | Node): void {
    for (const menu of this.getMenusFromNode(root)) {
      this.injectMenuItem(menu);
    }
  }

  private getMenusFromNode(root: ParentNode | Node): HTMLElement[] {
    if (!(root instanceof Element) && root !== this.deps.document) {
      return [];
    }

    const menus: HTMLElement[] = [];

    if (root instanceof HTMLElement && root.matches(MENU_SELECTOR)) {
      menus.push(root);
    }

    if ("querySelectorAll" in root) {
      menus.push(
        ...Array.from(root.querySelectorAll<HTMLElement>(MENU_SELECTOR)),
      );
    }

    return menus;
  }

  private injectMenuItem(menu: HTMLElement): void {
    if (menu.querySelector(`.${MENU_ITEM_CLASS}`)) {
      return;
    }

    const menuItem = this.deps.document.createElement("div");
    menuItem.className = `TUXMenuItem ${MENU_ITEM_CLASS}`;
    menuItem.setAttribute("role", "menuitem");
    menuItem.tabIndex = 0;
    menuItem.style.cursor = "pointer";

    const iconContainer = this.deps.document.createElement("div");
    iconContainer.className = "TUXMenuItem-leadingIcon";

    const iconImage = this.deps.document.createElement("img");
    iconImage.className = "memex-tiktok-save-icon";
    iconImage.alt = "";
    iconImage.width = 20;
    iconImage.style.display = "block";
    iconImage.style.objectFit = "contain";

    const spinner = this.deps.document.createElement("span");
    spinner.className = "memex-tiktok-save-spinner";
    spinner.setAttribute("aria-hidden", "true");
    spinner.style.display = "none";
    spinner.style.width = `${LOADING_SPINNER_SIZE_PX}px`;
    spinner.style.height = `${LOADING_SPINNER_SIZE_PX}px`;
    spinner.style.boxSizing = "border-box";
    spinner.style.border = "2px solid";
    spinner.style.borderColor = LOADING_SPINNER_BORDER_COLOR;
    spinner.style.borderBottomColor = LOADING_SPINNER_ACTIVE_COLOR;
    spinner.style.borderRadius = "50%";
    spinner.style.animation = "memex-tiktok-save-spin 0.8s linear infinite";

    iconContainer.appendChild(iconImage);
    iconContainer.appendChild(spinner);

    const label = this.deps.document.createElement("span");
    label.className =
      "TUXText TUXText--tiktok-sans TUXText--weight-medium TUXText--truncate TUXMenuItem-label";

    menuItem.appendChild(iconContainer);
    menuItem.appendChild(label);
    menuItem.addEventListener("click", () => {
      this.handleMenuItemClick(menuItem);
    });
    menuItem.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }

      event.preventDefault();
      this.handleMenuItemClick(menuItem);
    });

    this.setMenuItemState(menuItem, "pristine");
    menu.appendChild(menuItem);
  }

  private handleMenuItemClick(menuItem: HTMLElement): void {
    if (menuItem.dataset.loadState === "running") {
      return;
    }

    const videoUrl = this.resolveVideoUrl(menuItem);
    void runBoundaryEffect(
      videoUrl
        ? this.saveMenuVideoEffect(menuItem, videoUrl)
        : this.failMenuItemEffect(
            menuItem,
            new Error("Could not find TikTok video URL from context menu"),
          ),
    );
  }

  /** The save and its result finish also after the script stops. */
  private saveMenuVideoEffect(
    menuItem: HTMLElement,
    videoUrl: string,
  ): Effect.Effect<void> {
    const saveRequest = { id: generateUUID(), url: videoUrl };
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        this.dismissContextMenu(menuItem);
        this.setMenuItemState(menuItem, "running");
        const { userId } = yield* this.deps.readSaveAccount();
        if (!this.uiEvents) {
          return yield* Effect.fail(
            new Error("TikTok save events are not attached"),
          );
        }
        this.uiEvents.emitDetached({
          type: "showSaveNotification",
          notificationType: "tiktok",
          status: "saving",
          saveRequest,
        });

        const receipt = yield* Effect.tryPromise({
          try: () =>
            this.deps.bgModules.pageInteractions.saveContentEntity({
              data: { url: videoUrl },
              responseMode: "receipt",
              expectedUserId: userId,
            }),
          catch: (error) => error,
        });
        this.setMenuItemState(menuItem, "success");
        this.uiEvents.emitDetached({
          type: "showSaveNotification",
          notificationType: "tiktok",
          status: "success",
          saveRequest: {
            ...saveRequest,
            processingRequestId: receipt.processingRequestId,
          },
        });
        yield* trackTikTokOnboardingSaveEffect({ videoUrl, deps: this.deps });
      }).pipe(
        Effect.catch((error) => {
          this.uiEvents?.emitDetached({
            type: "showSaveNotification",
            notificationType: "tiktok",
            status: "error",
            saveRequest,
          });
          return this.failMenuItemEffect(menuItem, error);
        }),
      ),
    );
  }

  private failMenuItemEffect(
    menuItem: HTMLElement,
    error: unknown,
  ): Effect.Effect<void> {
    return Effect.suspend(() => {
      this.setMenuItemState(menuItem, "error");
      return this.reportSaveFailureEffect(error, "tiktok-context-menu-save");
    });
  }

  private dismissContextMenu(menuItem: HTMLElement): void {
    const popover = menuItem.closest<HTMLElement>(POPOVER_SELECTOR);
    if (popover) {
      popover.remove();
      return;
    }

    const menu = menuItem.closest<HTMLElement>(MENU_SELECTOR);
    menu?.remove();
  }

  private findSiblingVideoHref(menuItem: HTMLElement): string | null {
    const parent = menuItem.parentElement;
    if (!parent) {
      return null;
    }

    for (const sibling of Array.from(parent.children)) {
      if (sibling === menuItem) {
        continue;
      }

      const directLink =
        sibling instanceof HTMLAnchorElement &&
        sibling.matches(VIDEO_LINK_SELECTOR)
          ? sibling
          : null;
      if (directLink) {
        return directLink.getAttribute("href") ?? directLink.href;
      }

      const nestedLink =
        sibling instanceof Element
          ? sibling.querySelector<HTMLAnchorElement>(VIDEO_LINK_SELECTOR)
          : null;
      if (nestedLink) {
        return nestedLink.getAttribute("href") ?? nestedLink.href;
      }
    }

    return (
      parent
        .querySelector<HTMLAnchorElement>(VIDEO_LINK_SELECTOR)
        ?.getAttribute("href") ??
      parent.querySelector<HTMLAnchorElement>(VIDEO_LINK_SELECTOR)?.href ??
      null
    );
  }

  private resolveVideoUrl(menuItem: HTMLElement): string | null {
    const siblingHref = this.findSiblingVideoHref(menuItem);
    if (siblingHref) {
      return new URL(siblingHref, `https://${TIKTOK_HOSTNAME}`).toString();
    }

    return getTikTokVideoIdFromUrl(window.location.href)
      ? window.location.href
      : null;
  }

  private reportSaveFailureEffect(
    error: unknown,
    source: string,
  ): Effect.Effect<void> {
    return reportFeedSaveFailureEffect({
      error,
      context: `cs-${source}`,
      upgrade: { source },
      deps: this.deps,
    });
  }

  private setMenuItemState(menuItem: HTMLElement, state: TaskState): void {
    const label = menuItem.querySelector<HTMLElement>(".TUXText");
    const iconImage = menuItem.querySelector<HTMLImageElement>(
      ".memex-tiktok-save-icon",
    );
    const spinner = menuItem.querySelector<HTMLElement>(
      ".memex-tiktok-save-spinner",
    );

    if (!label) {
      return;
    }

    menuItem.dataset.loadState = state;

    if (state === "running") {
      menuItem.setAttribute("aria-busy", "true");
      menuItem.setAttribute("aria-disabled", "true");
      menuItem.style.pointerEvents = "none";
      if (iconImage) {
        iconImage.style.display = "none";
      }
      if (spinner) {
        spinner.style.display = "block";
      }
      label.textContent = LOADING_BUTTON_LABEL;
      return;
    }

    menuItem.removeAttribute("aria-busy");
    if (iconImage) {
      iconImage.style.display = "block";
    }
    if (spinner) {
      spinner.style.display = "none";
    }

    if (state === "success") {
      menuItem.setAttribute("aria-disabled", "true");
      menuItem.style.pointerEvents = "none";
      if (iconImage) {
        iconImage.src = this.checkIconUrl;
      }
      label.textContent = SUCCESS_BUTTON_LABEL;
      return;
    }

    menuItem.removeAttribute("aria-disabled");
    menuItem.style.pointerEvents = "";

    if (state === "error") {
      if (iconImage) {
        iconImage.src = this.warningIconUrl;
      }
      label.textContent = ERROR_BUTTON_LABEL;
      return;
    }

    if (iconImage) {
      iconImage.src = this.memexLogoUrl;
    }
    label.textContent = DEFAULT_BUTTON_LABEL;
  }
}

/** The onboarding write and its failure report finish also after the script stops. */
function trackTikTokOnboardingSaveEffect({
  videoUrl,
  deps,
}: {
  videoUrl: string;
  deps: Pick<ContentScriptServicesDeps, "bgModules">;
}): Effect.Effect<void> {
  return Effect.uninterruptible(
    Effect.tryPromise({
      try: () =>
        deps.bgModules.onboarding.trackAction({
          action: "save-page",
          url: videoUrl,
        }),
      catch: (error) => error,
    }).pipe(
      Effect.asVoid,
      Effect.catch((error) =>
        Effect.sync(() =>
          deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "tiktok-onboarding-save",
              errorClass: "yellow",
            },
          }),
        ),
      ),
    ),
  );
}
