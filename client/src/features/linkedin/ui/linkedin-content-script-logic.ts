import { Effect } from "effect";
import type { ContentScriptServicesDeps } from "@/features/core/live/services/content-script/types";
import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { isLinkedInHost } from "../utils/content-script-host";
import {
  buildPostUrl,
  getCurrentPostDetailUrn,
  getQuotedPostUrlForMenuItem,
  getTargetUrnFromEmbedMenuItem,
} from "../utils/linkedin-post-urls";
import { setMenuItemIcon } from "../utils/linkedin-menu-icons";
import {
  getAddTagsPillFromEvent,
  setMenuItemAddTagsPill,
  stopLinkedInMenuEvent,
} from "../utils/linkedin-add-tags-pill";
import {
  getDetailControlMenusFromNode,
  getEmbedMenuItemsFromNode,
  getPrivatePostReportMenuItemsFromNode,
} from "../utils/linkedin-menu-search";
import { injectPrivatePostMenuItem } from "../utils/linkedin-private-post-item";
import {
  PRIVATE_POST_MENU_ITEM_CLASS,
  SAVE_POST_MENU_ITEM_CLASS,
  getMenuItemControl,
  getMenuItemPlacementAnchor,
  getMenuItemRow,
  getNativeSaveMenuItem,
  isMenuItemPlacedAfter,
  placeInjectedMenuItems,
  removeInjectedMenuItems,
  setMenuItemHref,
} from "../utils/linkedin-menu-items";
import { setMenuItemState } from "../utils/linkedin-menu-item-state";
import { ensureOpenPostMenuItem } from "../utils/linkedin-open-post-item";

const ADD_TAGS_WINDOW_EVENT_NAMES = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "touchstart",
  "touchend",
  "click",
  "keydown",
] as const;

type LinkedInContentScriptLogicDeps = ContentScriptServicesDeps & {
  services: { logger: LoggerServiceInterface };
};

export class LinkedInContentScriptLogic extends Logic<
  LinkedInContentScriptLogicDeps,
  Record<string, never>
> {
  private observer: MutationObserver | null = null;
  private uiEvents?: EventEmitter<ExtUIEvent>;
  private readonly pendingSaves = new WeakMap<HTMLElement, string>();
  private addTagsActivationTimeoutId: number | null = null;
  private lastAddTagsActivationAt = 0;

  constructor(deps: LinkedInContentScriptLogicDeps) {
    super({ deps, initialState: {} });
  }

  attachEvents(events: EventEmitter<ExtUIEvent>): void {
    this.uiEvents = events;
  }

  /** Runs at the start of the cleanup, before later changes of the page. */
  private stopMenus = (): void => {
    this.observer?.disconnect();
    this.observer = null;
    if (this.addTagsActivationTimeoutId != null) {
      this.deps.document.defaultView?.clearTimeout(
        this.addTagsActivationTimeoutId,
      );
      this.addTagsActivationTimeoutId = null;
    }
  };

  protected override async onInitialize(): Promise<void> {
    if (!this.shouldRun()) {
      return;
    }
    const { signal } = this;
    signal.addEventListener("abort", this.stopMenus, { once: true });
    this.setupAddTagsEventInterception();

    if (this.deps.document.body) {
      this.initializeMenus();
      return;
    }

    this.deps.document.addEventListener(
      "DOMContentLoaded",
      this.initializeMenus,
      { once: true, signal },
    );
  }

  private initializeMenus = (): void => {
    this.injectIntoMenus(this.deps.document);
    this.setupMutationObserver();
  };

  private shouldRun(): boolean {
    return isLinkedInHost(this.deps.document.location);
  }

  private setupAddTagsEventInterception(): void {
    const win = this.deps.document.defaultView;
    if (!win) {
      return;
    }

    const { signal } = this;
    for (const eventName of ADD_TAGS_WINDOW_EVENT_NAMES) {
      win.addEventListener(
        eventName,
        (event) => this.handleAddTagsWindowEvent(event),
        { capture: true, signal },
      );
    }
  }

  private handleAddTagsWindowEvent(event: Event): void {
    const pill = getAddTagsPillFromEvent(event);
    if (!pill) {
      return;
    }

    stopLinkedInMenuEvent(event);
    if (this.shouldActivateAddTagsPill(event)) {
      this.scheduleAddTagsPillActivation(pill);
    }
  }

  private shouldActivateAddTagsPill(event: Event): boolean {
    if (
      event instanceof KeyboardEvent &&
      event.key !== "Enter" &&
      event.key !== " "
    ) {
      return false;
    }
    if (!(
      event.type === "click" ||
      event.type === "keydown" ||
      event.type === "pointerup" ||
      event.type === "mouseup" ||
      event.type === "touchend"
    )) {
      return false;
    }

    const now = Date.now();
    if (now - this.lastAddTagsActivationAt < 600) {
      return false;
    }
    this.lastAddTagsActivationAt = now;
    return true;
  }

  private scheduleAddTagsPillActivation(pill: HTMLElement): void {
    const win = this.deps.document.defaultView;
    if (!win) {
      this.handleAddTagsPillClick(pill);
      return;
    }

    if (this.addTagsActivationTimeoutId != null) {
      win.clearTimeout(this.addTagsActivationTimeoutId);
    }

    this.addTagsActivationTimeoutId = win.setTimeout(() => {
      this.addTagsActivationTimeoutId = null;
      if (pill.isConnected) {
        this.handleAddTagsPillClick(pill);
      }
    }, 0);
  }

  private setupMutationObserver(): void {
    if (this.observer || !this.deps.document.body) {
      return;
    }

    this.observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "attributes" && mutation.target instanceof Node) {
          this.injectIntoMenus(mutation.target);
        }

        mutation.addedNodes.forEach((node) => {
          this.injectIntoMenus(node);
        });
      }
    });

    this.observer.observe(this.deps.document.body, {
      attributeFilter: ["aria-hidden", "class"],
      attributes: true,
      childList: true,
      subtree: true,
    });
  }

  private injectIntoMenus(root: ParentNode | Node): void {
    for (const detailMenu of getDetailControlMenusFromNode(this.deps, root)) {
      this.injectIntoDetailControlMenu(detailMenu);
    }

    for (const embedMenuItem of getEmbedMenuItemsFromNode(this.deps, root)) {
      this.injectSavePostMenuItem(embedMenuItem);
    }

    for (const reportMenuItem of getPrivatePostReportMenuItemsFromNode(
      this.deps,
      root,
    )) {
      injectPrivatePostMenuItem(this.deps, reportMenuItem);
    }
  }

  private injectIntoDetailControlMenu(menu: Element): void {
    const targetUrn = getCurrentPostDetailUrn(this.deps);
    if (!targetUrn) {
      return;
    }

    const nativeSaveMenuItem = getNativeSaveMenuItem(
      menu,
      '[role="menuitem"], [role="button"]',
    );
    if (!nativeSaveMenuItem) {
      return;
    }

    this.injectSavePostMenuItemFromTemplate({
      parent: menu,
      templateMenuItem: nativeSaveMenuItem,
      templateRow: getMenuItemRow(nativeSaveMenuItem),
      targetUrn,
      nativeSaveMenuItem,
    });
  }

  private injectSavePostMenuItem(embedMenuItem: HTMLAnchorElement): void {
    const targetUrn = getTargetUrnFromEmbedMenuItem(this.deps, embedMenuItem);
    const parent = embedMenuItem.parentElement;
    if (!targetUrn || !parent) {
      return;
    }

    const nativeSaveMenuItem = getNativeSaveMenuItem(parent);
    if (!nativeSaveMenuItem) {
      return;
    }

    removeInjectedMenuItems(parent, PRIVATE_POST_MENU_ITEM_CLASS);

    const postUrl = buildPostUrl(targetUrn);
    const existingMenuItem = parent.querySelector<HTMLAnchorElement>(
      `.${SAVE_POST_MENU_ITEM_CLASS}`,
    );
    if (existingMenuItem) {
      const previousTargetUrn = existingMenuItem.dataset.linkedinPostUrn;
      existingMenuItem.href = postUrl;
      existingMenuItem.dataset.linkedinPostUrn = targetUrn;
      existingMenuItem.dataset.linkedinPostUrl = postUrl;
      const quotedPostUrl = getQuotedPostUrlForMenuItem(
        this.deps,
        embedMenuItem,
        targetUrn,
      );
      if (quotedPostUrl) {
        existingMenuItem.dataset.linkedinQuotedPostUrl = quotedPostUrl;
      } else {
        delete existingMenuItem.dataset.linkedinQuotedPostUrl;
      }
      if (
        previousTargetUrn !== targetUrn ||
        (existingMenuItem.dataset.loadState !== "success" &&
          existingMenuItem.dataset.loadState !== "running")
      ) {
        setMenuItemState(this.deps, existingMenuItem, "pristine");
      } else if (existingMenuItem.dataset.loadState === "success") {
        setMenuItemIcon(this.deps, existingMenuItem, "check");
      }
      setMenuItemAddTagsPill(
        this.deps,
        existingMenuItem,
        postUrl,
        this.handleAddTagsPillClick,
      );
      const openPostMenuItem = ensureOpenPostMenuItem(
        this.deps,
        parent,
        embedMenuItem,
        postUrl,
        targetUrn,
      );
      placeInjectedMenuItems(
        nativeSaveMenuItem,
        existingMenuItem,
        openPostMenuItem,
      );
      return;
    }

    const savePostMenuItem = embedMenuItem.cloneNode(true) as HTMLAnchorElement;
    savePostMenuItem.classList.add(SAVE_POST_MENU_ITEM_CLASS);
    savePostMenuItem.href = postUrl;
    savePostMenuItem.dataset.linkedinPostUrn = targetUrn;
    savePostMenuItem.dataset.linkedinPostUrl = postUrl;
    const quotedPostUrl = getQuotedPostUrlForMenuItem(
      this.deps,
      embedMenuItem,
      targetUrn,
    );
    if (quotedPostUrl) {
      savePostMenuItem.dataset.linkedinQuotedPostUrl = quotedPostUrl;
    }
    savePostMenuItem.removeAttribute("componentkey");
    savePostMenuItem.removeAttribute("target");
    savePostMenuItem.removeAttribute("rel");
    savePostMenuItem
      .querySelectorAll("[componentkey]")
      .forEach((element) => element.removeAttribute("componentkey"));
    savePostMenuItem
      .querySelectorAll("#embed-small")
      .forEach((element) => element.removeAttribute("id"));
    setMenuItemIcon(this.deps, savePostMenuItem);
    setMenuItemState(this.deps, savePostMenuItem, "pristine");
    setMenuItemAddTagsPill(
      this.deps,
      savePostMenuItem,
      postUrl,
      this.handleAddTagsPillClick,
    );
    savePostMenuItem.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.handleSaveMenuItemClick(savePostMenuItem);
    });
    savePostMenuItem.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      this.handleSaveMenuItemClick(savePostMenuItem);
    });

    const openPostMenuItem = ensureOpenPostMenuItem(
      this.deps,
      parent,
      embedMenuItem,
      postUrl,
      targetUrn,
    );
    placeInjectedMenuItems(
      nativeSaveMenuItem,
      savePostMenuItem,
      openPostMenuItem,
    );
  }

  private injectSavePostMenuItemFromTemplate(params: {
    parent: Element;
    templateMenuItem: HTMLElement;
    templateRow?: HTMLElement;
    targetUrn: string;
    nativeSaveMenuItem: HTMLElement;
  }): void {
    const postUrl = buildPostUrl(params.targetUrn);
    const existingMenuItem = params.parent.querySelector<HTMLElement>(
      `.${SAVE_POST_MENU_ITEM_CLASS}`,
    );
    if (existingMenuItem) {
      const existingRow = getMenuItemRow(existingMenuItem);
      const placementAnchor = getMenuItemPlacementAnchor(
        params.nativeSaveMenuItem,
      );
      const placementItem = existingRow ?? existingMenuItem;
      const isCurrentTarget =
        existingMenuItem.dataset.linkedinPostUrn === params.targetUrn;
      if (
        isCurrentTarget &&
        isMenuItemPlacedAfter(placementAnchor, placementItem)
      ) {
        return;
      }

      if (!isCurrentTarget) {
        setMenuItemHref(existingMenuItem, postUrl);
        existingMenuItem.dataset.linkedinPostUrn = params.targetUrn;
        existingMenuItem.dataset.linkedinPostUrl = postUrl;
        setMenuItemState(this.deps, existingMenuItem, "pristine");
        setMenuItemAddTagsPill(
          this.deps,
          existingMenuItem,
          postUrl,
          this.handleAddTagsPillClick,
        );
      }

      placeInjectedMenuItems(placementAnchor, placementItem, undefined);
      return;
    }

    const clonedTemplate = (
      params.templateRow ?? params.templateMenuItem
    ).cloneNode(true) as HTMLElement;
    const savePostMenuItem =
      getMenuItemControl(clonedTemplate) ?? clonedTemplate;
    savePostMenuItem.classList.add(SAVE_POST_MENU_ITEM_CLASS);
    setMenuItemHref(savePostMenuItem, postUrl);
    savePostMenuItem.dataset.linkedinPostUrn = params.targetUrn;
    savePostMenuItem.dataset.linkedinPostUrl = postUrl;
    savePostMenuItem.removeAttribute("componentkey");
    savePostMenuItem.removeAttribute("target");
    savePostMenuItem.removeAttribute("rel");
    savePostMenuItem
      .querySelectorAll("[componentkey]")
      .forEach((element) => element.removeAttribute("componentkey"));
    savePostMenuItem
      .querySelectorAll("#embed-small")
      .forEach((element) => element.removeAttribute("id"));
    setMenuItemIcon(this.deps, savePostMenuItem);
    setMenuItemState(this.deps, savePostMenuItem, "pristine");
    setMenuItemAddTagsPill(
      this.deps,
      savePostMenuItem,
      postUrl,
      this.handleAddTagsPillClick,
    );
    savePostMenuItem.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.handleSaveMenuItemClick(savePostMenuItem);
    });
    savePostMenuItem.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      this.handleSaveMenuItemClick(savePostMenuItem);
    });

    placeInjectedMenuItems(
      getMenuItemPlacementAnchor(params.nativeSaveMenuItem),
      clonedTemplate,
      undefined,
    );
  }

  private handleAddTagsPillClick = (pill: HTMLElement): void => {
    const postUrl = pill.dataset.linkedinPostUrl;
    if (!postUrl) {
      this.deps.services.logger.error(
        "Memex: Could not find LinkedIn post URL to tag",
      );
      return;
    }

    if (!this.uiEvents) {
      this.deps.services.logger.error(
        "Memex: Could not open LinkedIn tag picker",
      );
      return;
    }

    this.uiEvents.emitDetached({
      type: "linkedinPostTagPickerRequested",
      postUrl,
      targetElement: pill,
    });
  };

  private handleSaveMenuItemClick(menuItem: HTMLElement): void {
    if (
      menuItem.dataset.loadState === "running" ||
      menuItem.dataset.loadState === "success"
    ) {
      return;
    }

    const postUrl = menuItem.dataset.linkedinPostUrl;
    if (!postUrl) {
      setMenuItemState(this.deps, menuItem, "error");
      this.deps.services.logger.error(
        "Memex: Could not find LinkedIn post URL to save",
      );
      return;
    }

    setMenuItemState(this.deps, menuItem, "running");
    void runBoundaryEffect(this.savePostEffect(menuItem, postUrl));
  }

  /** The save and its result finish also after the script stops. */
  private savePostEffect(
    menuItem: HTMLElement,
    postUrl: string,
  ): Effect.Effect<void> {
    const { bgModules, services } = this.deps;
    const saveRequest = { id: generateUUID(), url: postUrl };
    const isCurrentSave = () =>
      menuItem.dataset.linkedinPostUrl === postUrl &&
      this.pendingSaves.get(menuItem) === saveRequest.id;
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        this.pendingSaves.set(menuItem, saveRequest.id);
        const { userId } = yield* this.deps.readSaveAccount();
        this.uiEvents?.emitDetached({
          type: "showSaveNotification",
          notificationType: "linkedin",
          status: "saving",
          saveRequest,
        });
        const quotedPostUrl = menuItem.dataset.linkedinQuotedPostUrl;
        const entity = yield* Effect.tryPromise({
          try: () =>
            bgModules.pageInteractions.saveContentEntity({
              data: {
                type: "linkedin",
                url: postUrl,
                ...(quotedPostUrl ? { quoted_post_url: quotedPostUrl } : {}),
              },
              responseMode: "content",
              waitForFetch: true,
              waitForEnrichment: false,
              expectedUserId: userId,
            }),
          catch: (error) => error,
        });
        if (isCurrentSave()) {
          setMenuItemState(this.deps, menuItem, "success");
        }
        this.uiEvents?.emitDetached({
          type: "showSaveNotification",
          notificationType: "linkedin",
          status: "success",
          saveRequest: { ...saveRequest, entity },
        });
        this.uiEvents?.emitDetached({
          type: "onboarding_completeSubsteps",
          substepIds: ["save-content-linkedin"],
        });
      }),
    ).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          if (isCurrentSave()) {
            setMenuItemState(this.deps, menuItem, "error");
          }
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: report a failed LinkedIn save even after the content script stops.
          bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "linkedin:save-post",
              errorClass: "red",
            },
          });
          this.uiEvents?.emitDetached({
            type: "showSaveNotification",
            notificationType: "linkedin",
            status: "error",
            saveRequest,
          });
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: log a failed LinkedIn save even after the content script stops.
          services.logger.error("Memex: Failed to save LinkedIn post", {
            error,
          });
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (this.pendingSaves.get(menuItem) === saveRequest.id) {
            this.pendingSaves.delete(menuItem);
          }
        }),
      ),
      Effect.uninterruptible,
    );
  }
}
