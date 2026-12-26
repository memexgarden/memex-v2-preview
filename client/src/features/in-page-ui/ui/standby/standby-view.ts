import THEME_TOKENS from "@/features/core/ui/theme.css?inline&memex-theme-tokens";
import {
  resolveUIThemePreference,
  subscribeToSystemUIThemeChange,
} from "@/features/ui-theme/utils/ui-theme-bootstrap";
import { applyThemeModeToTarget } from "@/features/ui-theme/utils/mode";
import { keepHostAttached } from "../../utils/keep-host-attached";
import type { StandbyTriggerHandoff } from "../../types";
import {
  followTriggerCorner,
  isTriggerAlwaysRevealed,
  isWhereActionsOpen,
  type PointerPlace,
} from "../sidebar/sidebar-trigger-reveal";
import type {
  InPageStandbyLogic,
  StandbyNoticePlace,
} from "./in-page-standby-logic";
import STANDBY_STYLES from "./standby.css?inline";

const STANDBY_HOST_ID = "memex-in-page-standby-host";

/** A quick load shows no progress, which would only flicker. */
const SHOW_PROGRESS_AFTER_MS = 250;
/** The in-page UI can have no corner button, as while the sidebar is open. */
const KEEP_TRIGGER_MS = 1000;

/** The corner button and the notices of the standby, without React. Reviewed: RX-13 */
export class StandbyView {
  /** Stops what the view follows. */
  private readonly controller = new AbortController();
  private readonly stopKeepingAttached: () => void;
  private readonly host: HTMLElement;
  private readonly trigger: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly logo: HTMLElement;
  private readonly notice: HTMLElement;
  private stopReveal: AbortController | null = null;
  private revealPosition: "top" | "bottom" = "bottom";
  private progressTimer: ReturnType<typeof setTimeout> | undefined;
  private isProgressDue = false;
  private pointer: PointerPlace | null = null;
  private isSpaceDown = false;

  constructor(
    private readonly pageWindow: Window,
    logoUrl: string,
  ) {
    const { document } = pageWindow;
    document.getElementById(STANDBY_HOST_ID)?.remove();
    this.host = document.createElement("div");
    this.host.id = STANDBY_HOST_ID;
    this.host.style.cssText =
      "position: fixed; top: 10px; right: 10px; z-index: 2147483000; opacity: 1 !important;";
    const shadow = this.host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `${THEME_TOKENS}${STANDBY_STYLES}`;

    this.trigger = this.createElement("div", "trigger");
    this.trigger.hidden = true;
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.setAttribute("aria-label", "Open Memex actions");
    this.button.setAttribute("aria-description", "Not saved");
    this.logo = this.createElement("span", "logo");
    this.logo.setAttribute("aria-hidden", "true");
    this.logo.style.setProperty("--logo-url", `url("${logoUrl}")`);
    this.button.append(this.logo);
    const frame = this.createElement("div", "frame");
    frame.append(this.button);
    this.trigger.append(frame);

    this.notice = this.createElement("div", "notice");
    this.notice.setAttribute("role", "status");
    this.notice.hidden = true;
    shadow.append(style, this.trigger, this.notice);
    document.documentElement.append(this.host);
    this.stopKeepingAttached = keepHostAttached(this.host);
  }

  /** Shows the state of the standby, and gives it what the person does. */
  connect(logic: InPageStandbyLogic): void {
    const { signal } = this.controller;
    this.button.addEventListener("click", () => logic.openActions(), {
      signal,
    });
    // The first sign of a use without a pointer that hovers: a touch, or the
    // keyboard, which brings the button up.
    this.button.addEventListener("pointerdown", logic.prepareUi, { signal });
    this.button.addEventListener("focus", logic.prepareUi, { signal });
    for (const type of ["keydown", "keyup"] as const) {
      this.button.addEventListener(
        type,
        ({ key }) => {
          if (key === " ") this.isSpaceDown = type === "keydown";
        },
        { signal },
      );
    }
    this.button.addEventListener(
      "mouseenter",
      (event) => {
        this.followPointer(event);
        logic.openActions({ byPointer: true });
      },
      { signal },
    );
    this.pageWindow.addEventListener(
      "mousemove",
      (event) => this.followPointer(event),
      { capture: true, passive: true, signal },
    );
    this.pageWindow.document.documentElement.addEventListener(
      "mouseleave",
      () => {
        this.pointer = null;
      },
      { signal },
    );
    this.pageWindow.addEventListener(
      "resize",
      () => {
        if (!this.notice.hidden) this.placeNotice(logic.state.noticePlace);
      },
      { signal },
    );
    const render = () => this.render(logic);
    signal.addEventListener("abort", logic.subscribe(render));
    signal.addEventListener("abort", subscribeToSystemUIThemeChange(render));
    render();
  }

  readonly isRevealed = (): boolean =>
    !this.trigger.hidden && this.trigger.hasAttribute("data-visible");

  /**
   * Whether the pointer stayed after it came to the button. The button still
   * slides in then, so it can move away below a pointer that rests, and the
   * UI replaces it before it asks.
   */
  readonly isPointerThere = (): boolean =>
    this.pointer !== null &&
    isWhereActionsOpen(this.pointer, this.revealPosition);

  /**
   * The corner button of the in-page UI shows now. A finger that is still down
   * needs no handover: the browser clicks the button below it when it lifts.
   */
  readonly release: StandbyTriggerHandoff["release"] = () => {
    const hasFocus = this.host.shadowRoot?.activeElement === this.button;
    this.trigger.remove();
    this.trigger.hidden = true;
    this.stopReveal?.abort();
    return { hasFocus, isSpaceDown: hasFocus && this.isSpaceDown };
  };

  remove(): void {
    this.stopFollowing();
    this.release();
    this.stopKeepingAttached();
    this.host.remove();
  }

  private stopFollowing(): void {
    clearTimeout(this.progressTimer);
    this.controller.abort();
  }

  /** The button stays until the button or the actions of the UI replace it. */
  private finish(isPersonWaiting: boolean): void {
    this.stopFollowing();
    this.notice.hidden = true;
    const { pageWindow } = this;
    if (isPersonWaiting) {
      pageWindow.requestAnimationFrame(() =>
        pageWindow.requestAnimationFrame(() => this.remove()),
      );
    } else {
      pageWindow.setTimeout(() => this.remove(), KEEP_TRIGGER_MS);
    }
  }

  private createElement(tag: string, className: string): HTMLElement {
    const element = this.pageWindow.document.createElement(tag);
    element.className = className;
    return element;
  }

  private followPointer({ clientX, clientY }: MouseEvent): void {
    this.pointer = { clientX, clientY };
  }

  private render(logic: InPageStandbyLogic): void {
    const { state } = logic;
    if (state.isUiReady) {
      this.finish(state.isPersonWaiting);
      return;
    }
    applyThemeModeToTarget(
      resolveUIThemePreference(state.settings?.theme ?? "system"),
      this.host,
    );
    this.renderTrigger(logic);
    this.followProgress(logic);
    this.renderNotice(logic);
  }

  private renderTrigger(logic: InPageStandbyLogic): void {
    const { settings, isPageUnsaved } = logic.state;
    const look = isPageUnsaved ? settings?.trigger : null;
    this.trigger.hidden = !look;
    if (!look || !this.trigger.isConnected) return;
    this.trigger.dataset.position = look.position;
    this.trigger.dataset.size = look.size;
    if (this.stopReveal && this.revealPosition === look.position) return;
    this.stopReveal?.abort();
    this.stopReveal = new AbortController();
    this.revealPosition = look.position;
    followTriggerCorner({
      getPosition: () => look.position,
      onChange: (isRevealed) => {
        this.trigger.toggleAttribute("data-visible", isRevealed);
        // A button that every page shows does not tell that somebody comes.
        if (isRevealed && !isTriggerAlwaysRevealed()) logic.prepareUi();
      },
      signal: this.stopReveal.signal,
    });
  }

  private followProgress(logic: InPageStandbyLogic): void {
    if (logic.state.loadUiState !== "running") {
      clearTimeout(this.progressTimer);
      this.progressTimer = undefined;
      this.isProgressDue = false;
    } else {
      this.progressTimer ??= setTimeout(() => {
        this.isProgressDue = logic.state.loadUiState === "running";
        this.renderNotice(logic);
      }, SHOW_PROGRESS_AFTER_MS);
    }
  }

  private renderNotice(logic: InPageStandbyLogic): void {
    const { isOutdated, loadUiState, noticePlace } = logic.state;
    const isLoading = this.isProgressDue && logic.state.isPersonWaiting;
    const isLoadingInButton = isLoading && noticePlace === "trigger";
    this.button.replaceChildren(
      isLoadingInButton ? this.createElement("span", "spinner") : this.logo,
    );
    this.button.ariaBusy = isLoadingInButton ? "true" : null;

    if (isOutdated) {
      this.showNotice(logic, "Memex was updated. Reload this tab to use it.", {
        label: "Reload",
        run: () => this.pageWindow.location.reload(),
      });
    } else if (loadUiState === "error") {
      this.showNotice(logic, "Memex could not load.", {
        label: "Try again",
        run: logic.retry,
      });
    } else if (isLoading && !isLoadingInButton) {
      this.notice.replaceChildren(
        this.createElement("span", "spinner"),
        this.createText("Loading Memex…"),
      );
      this.placeNotice(noticePlace);
    } else {
      this.notice.hidden = true;
    }
  }

  private showNotice(
    logic: InPageStandbyLogic,
    message: string,
    action: { label: string; run(): void },
  ): void {
    this.notice.replaceChildren(
      this.createText(message),
      this.createNoticeButton(action.label, action.run),
      this.createNoticeButton("Close", logic.closeNotice, "close"),
    );
    this.placeNotice(logic.state.noticePlace);
  }

  private createText(text: string): HTMLElement {
    const element = this.createElement("span", "text");
    element.textContent = text;
    return element;
  }

  private createNoticeButton(
    label: string,
    run: () => void,
    className = "",
  ): HTMLButtonElement {
    const button = this.createElement("button", className) as HTMLButtonElement;
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", run);
    return button;
  }

  /** Under the selected text, or next to the corner of the button. */
  private placeNotice(place: StandbyNoticePlace): void {
    const { notice, pageWindow } = this;
    notice.hidden = false;
    if (typeof place === "string") {
      const isAtTop = this.trigger.dataset.position === "top";
      // A narrow window hides the button with a media query.
      const isBesideButton =
        pageWindow.getComputedStyle(this.trigger).display !== "none";
      notice.style.left = "auto";
      notice.style.right = isBesideButton ? "56px" : "8px";
      notice.style.top = isAtTop ? "8px" : "auto";
      notice.style.bottom = isAtTop ? "auto" : "8px";
      return;
    }
    const inside = (value: number, size: number, room: number) =>
      Math.max(8, Math.min(value, room - size - 8));
    notice.style.right = "auto";
    notice.style.bottom = "auto";
    // The text wraps earlier when the box starts further to the right.
    notice.style.left = "8px";
    const { width, height } = notice.getBoundingClientRect();
    // Without the scrollbar.
    const { clientWidth } = pageWindow.document.documentElement;
    notice.style.left = `${inside(place.left, width, clientWidth)}px`;
    notice.style.top = `${inside(place.bottom + 8, height, pageWindow.innerHeight)}px`;
  }
}
