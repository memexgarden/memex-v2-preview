import {
  resolveUIThemePreference,
  subscribeToSystemUIThemeChange,
} from "@/features/ui-theme/utils/ui-theme-bootstrap";
import { applyThemeModeToTarget } from "@/features/ui-theme/utils/mode";
import { keepHostAttached } from "../../utils/keep-host-attached";
import { followTriggerCorner } from "../sidebar/sidebar-trigger-reveal";
import type {
  InPageStandbyLogic,
  InPageStandbyState,
  StandbyNoticePlace,
} from "./in-page-standby-logic";
import STANDBY_STYLES from "./standby.css?inline";

const STANDBY_HOST_ID = "memex-in-page-standby-host";

/** From this distance the UI loads, so it is often ready at the first use. */
const PREPARE_DISTANCE_PX = 48;
/** A quick load shows no progress, which would only flicker. */
const SHOW_PROGRESS_AFTER_MS = 250;
/** The in-page UI can have no corner button, as while the sidebar is open. */
const KEEP_TRIGGER_MS = 1000;

/** The corner button and the notices of the standby, without React. */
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
  private pointer: { x: number; y: number } | null = null;
  private releasedButtonBox: DOMRect | null = null;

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
    style.textContent = STANDBY_STYLES;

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
      (event) => {
        this.followPointer(event);
        if (this.isPointerNear(event)) logic.prepareUi();
      },
      { capture: true, passive: true, signal },
    );
    // The page reports no move over a frame, or outside the window.
    const losePointer = () => {
      this.pointer = null;
    };
    this.button.addEventListener("mouseleave", losePointer, { signal });
    this.pageWindow.document.documentElement.addEventListener(
      "mouseleave",
      losePointer,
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
   * Whether the pointer is where the button is, or was until the release. The
   * UI takes the button off the page before it asks, which ends `:hover`.
   */
  readonly isHovered = (): boolean => {
    const { pointer } = this;
    if (!pointer) return false;
    const { left, right, top, bottom } =
      this.releasedButtonBox ?? this.button.getBoundingClientRect();
    return (
      pointer.x >= left &&
      pointer.x < right &&
      pointer.y >= top &&
      pointer.y < bottom
    );
  };

  /** The corner button of the in-page UI shows now. */
  readonly release = (): void => {
    this.releasedButtonBox ??= this.button.getBoundingClientRect();
    this.trigger.remove();
    this.trigger.hidden = true;
    this.stopReveal?.abort();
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
    this.pointer = { x: clientX, y: clientY };
  }

  private isPointerNear({ clientX, clientY }: MouseEvent): boolean {
    if (!this.isRevealed()) return false;
    const { left, top } = this.button.getBoundingClientRect();
    return (
      clientX >= left - PREPARE_DISTANCE_PX &&
      clientY >= top - PREPARE_DISTANCE_PX
    );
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
    this.renderTrigger(state);
    this.followProgress(logic);
    this.renderNotice(logic);
  }

  private renderTrigger({ settings, isPageUnsaved }: InPageStandbyState): void {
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
      onChange: (isRevealed) =>
        this.trigger.toggleAttribute("data-visible", isRevealed),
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
    const { width, height } = notice.getBoundingClientRect();
    if (typeof place === "string") {
      const isAtTop = this.trigger.dataset.position === "top";
      const isBesideButton = !this.trigger.hidden;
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
    notice.style.left = `${inside(place.left, width, pageWindow.innerWidth)}px`;
    notice.style.top = `${inside(place.bottom + 8, height, pageWindow.innerHeight)}px`;
  }
}
