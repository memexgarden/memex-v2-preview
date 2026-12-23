import { ICON_EXT_PATH_REGISTRY } from "@/features/icons/utils/constants";
import type { ContentScriptServicesDeps } from "@/features/core/live/services/content-script/types";
import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { Effect } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { Logic } from "@app/common/features/core/logic/logic";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { buildVideoTimestampSelector } from "@/features/core/utils/video-timestamp-note";
import { pickActiveVideo } from "@/features/social-media/utils/social-post-video";
import { isXVideoSummaryHost } from "../utils/content-script-host";
import type {
  TwitterVideoSummaryAssetServiceInterface,
  VideoSummaryGlobalReader,
} from "../types";
import {
  PREVIEW_PLAY_BUTTON_SELECTOR,
  SUMMARY_BUTTON_CLASS,
  VIDEO_CONTROL_BUTTON_SELECTOR,
  findButtonForVideo,
  findVideoForButton,
  getPlayButtonsFromNode,
  hasExistingSummaryButton,
} from "../utils/summary-button-search";
import {
  placeNextTo,
  replacePreviewPlayIcon,
} from "../utils/preview-play-button";
import { resolveTweetUrlForButton } from "../utils/tweet-status-url";
import { resolveTweetEntity } from "../utils/tweet-entity";
import { forceSvgWhite } from "../utils/memex-logo-svg";

const INJECTED_ATTRIBUTE = "data-memex-x-video-summary-injected";
const SUMMARY_BUTTON_LABEL = "Memex video actions";

let previewPlayAnchorCount = 0;

type SelectorReferenceRouting = "new-note" | "last-active-editor";

type XVideoSummaryContentScriptLogicDeps = ContentScriptServicesDeps & {
  assetService: TwitterVideoSummaryAssetServiceInterface;
  /** `CSS.supports` of the page. */
  supportsCss: (condition: string) => boolean;
};

export class XVideoSummaryContentScriptLogic extends Logic<
  XVideoSummaryContentScriptLogicDeps,
  Record<string, never>
> {
  private memexLogoUrl: string;
  private uiEvents?: EventEmitter<ExtUIEvent>;
  private errorListener?: AbortSignal;
  private pendingLogoError = false;
  private globalReader?: VideoSummaryGlobalReader;
  private memexLogoSvgPromise: Promise<SVGSVGElement | null> | null = null;
  private unsubscribeEvents: (() => void) | null = null;

  constructor(deps: XVideoSummaryContentScriptLogicDeps) {
    super({ deps, initialState: {} });
    this.memexLogoUrl = this.deps.webExtAPIs.runtime.getURL(
      ICON_EXT_PATH_REGISTRY.memexLogoSolid ?? "",
    );
  }

  attachEvents(
    events: EventEmitter<ExtUIEvent>,
    globalReader: VideoSummaryGlobalReader,
  ): void {
    this.uiEvents = events;
    this.globalReader = globalReader;
    this.listenToUiEvents();
    this.showPendingLogoError();
  }

  onErrorListenerReady = (signal: AbortSignal): void => {
    this.errorListener = signal;
    this.showPendingLogoError();
  };

  private showPendingLogoError(): void {
    if (!this.errorListener || this.errorListener.aborted) return;
    if (!this.pendingLogoError || !this.uiEvents || this.signal.aborted) return;
    this.pendingLogoError = false;
    this.uiEvents.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: "Could not load the Memex video button logo.",
    });
  }

  private listenToUiEvents(): void {
    this.unsubscribeEvents?.();
    if (!this.uiEvents) {
      return;
    }

    this.unsubscribeEvents = this.listen(this.uiEvents, (event) => {
      if (event.type === "videoActionRequested") {
        if (
          !(event.targetElement instanceof HTMLButtonElement) ||
          !event.targetElement.classList.contains(SUMMARY_BUTTON_CLASS)
        ) {
          return;
        }
        if (event.action === "ask") {
          void this.handleSummaryButtonClick(event.targetElement, {
            shiftKey: event.shiftKey,
          });
          return;
        }
        if (event.action === "transcript") {
          this.showTranscript(event.targetElement);
          return;
        }
        if (event.startTime != null) {
          void this.addTimestampNote({
            button: event.targetElement,
            startTime: event.startTime,
            routing: "new-note",
          });
        }
        return;
      }
      if (
        event.type === "videoTimestampReferenceRequested" &&
        this.shouldRun()
      ) {
        this.addTimestampNoteForActiveVideo(event.routing);
      }
    });
  }

  protected override async onInitialize(): Promise<void> {
    this.memexLogoSvgPromise = null;
    this.registerCleanup(() => {
      this.pendingLogoError = false;
    });
    this.listenToUiEvents();
    if (!this.shouldRun()) {
      return;
    }

    if (this.deps.document.body) {
      this.startButtonInjection();
      return;
    }

    this.deps.document.addEventListener(
      "DOMContentLoaded",
      this.startButtonInjection,
      { once: true, signal: this.signal },
    );
  }

  private startButtonInjection = (): void => {
    this.injectIntoPlayButtons(this.deps.document);
    this.setupMutationObserver();
  };

  private shouldRun(): boolean {
    return isXVideoSummaryHost(window.location);
  }

  private setupMutationObserver(): void {
    if (!this.deps.document.body) {
      return;
    }

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (
          mutation.type === "attributes" &&
          mutation.target instanceof HTMLButtonElement
        ) {
          this.injectNextToPlayButton(mutation.target);
          continue;
        }

        mutation.addedNodes.forEach((node) => {
          this.injectIntoPlayButtons(node);
        });
      }
    });

    observer.observe(this.deps.document.body, {
      attributes: true,
      attributeFilter: ["aria-label"],
      childList: true,
      subtree: true,
    });
    // The abort disconnects at once, before later changes of the page.
    this.signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  }

  private injectIntoPlayButtons(root: ParentNode | Node): void {
    for (const button of getPlayButtonsFromNode(this.deps, root)) {
      this.injectNextToPlayButton(button);
    }
  }

  private injectNextToPlayButton(playButton: HTMLButtonElement): void {
    if (!playButton.matches(VIDEO_CONTROL_BUTTON_SELECTOR)) {
      return;
    }

    if (hasExistingSummaryButton(playButton)) {
      playButton.setAttribute(INJECTED_ATTRIBUTE, "true");
      return;
    }

    const summaryButton = this.createSummaryButton(playButton);
    playButton.insertAdjacentElement("afterend", summaryButton);
    playButton.setAttribute(INJECTED_ATTRIBUTE, "true");
  }

  private createSummaryButton(
    sourceButton: HTMLButtonElement,
  ): HTMLButtonElement {
    const button = sourceButton.cloneNode(true) as HTMLButtonElement;
    button.type = "button";
    button.classList.add(SUMMARY_BUTTON_CLASS);
    button.setAttribute("aria-label", SUMMARY_BUTTON_LABEL);
    button.title = SUMMARY_BUTTON_LABEL;
    button.removeAttribute("id");
    button.removeAttribute("data-testid");
    button.removeAttribute(INJECTED_ATTRIBUTE);
    button.style.backgroundColor = "transparent";

    const icon = this.deps.document.createElement("img");
    icon.alt = "";
    icon.src = this.memexLogoUrl;
    icon.width = 18;
    icon.height = 18;
    icon.style.display = "block";
    icon.style.filter = "brightness(0) invert(1)";
    icon.style.objectFit = "contain";

    const sourceIcon = button.querySelector("svg");
    if (sourceIcon && sourceButton.matches(PREVIEW_PLAY_BUTTON_SELECTOR)) {
      replacePreviewPlayIcon(this.deps, button, sourceIcon, icon);
      placeNextTo(
        this.deps,
        sourceButton,
        button,
        () => ++previewPlayAnchorCount,
      );
    } else if (sourceIcon) {
      sourceIcon.replaceWith(icon);
    } else {
      button.replaceChildren(icon);
    }

    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) {
        void this.handleSummaryButtonClick(button, { shiftKey: true });
        return;
      }
      this.openActionMenu(button);
    });
    button.addEventListener("mouseenter", () => {
      button.style.backgroundColor =
        getComputedStyle(button).getPropertyValue("--accent");
    });
    button.addEventListener("mouseleave", () => {
      button.style.backgroundColor = "transparent";
    });
    void this.replaceFallbackIconWithSvg(icon);

    return button;
  }

  private openActionMenu(button: HTMLButtonElement): void {
    const video = findVideoForButton(button);
    const currentTime = video?.currentTime;
    this.uiEvents?.emit({
      type: "videoActionMenuRequested",
      targetElement: button,
      video,
      startTime:
        currentTime != null && Number.isFinite(currentTime)
          ? currentTime
          : null,
    });
  }

  private showTranscript(button: HTMLButtonElement): void {
    const article = button.closest("article");
    const tweetUrl = article
      ? resolveTweetUrlForButton({ article, button })
      : null;
    if (!tweetUrl) {
      this.uiEvents?.emit({
        type: "showError",
        errorCategory: "yellow",
        message: "Could not find the X post for this video.",
      });
      return;
    }
    this.uiEvents?.emit({
      type: "sidebarOpen",
      route: "transcript",
      mode: "sidebar",
      forceOpen: true,
      readerContent: {
        type: "twitter-video-transcript",
        sourceUrl: tweetUrl,
      },
    });
  }

  private addTimestampNoteForActiveVideo(
    routing: SelectorReferenceRouting,
  ): void {
    const video =
      pickActiveVideo(
        Array.from(
          this.deps.document.querySelectorAll<HTMLVideoElement>("video"),
        ).map((candidate) => ({ video: candidate })),
      )?.video ?? null;
    const button = video ? findButtonForVideo(video) : null;
    if (!video || !button || !Number.isFinite(video.currentTime)) {
      this.uiEvents?.emit({
        type: "showError",
        errorCategory: "yellow",
        message: "Could not find an X video on this page.",
      });
      return;
    }

    void this.addTimestampNote({
      button,
      startTime: video.currentTime,
      routing,
    });
  }

  private async addTimestampNote(params: {
    button: HTMLButtonElement;
    startTime: number;
    routing: SelectorReferenceRouting;
  }): Promise<void> {
    if (!this.uiEvents) {
      return;
    }

    try {
      const article = params.button.closest("article");
      const tweetUrl = article
        ? resolveTweetUrlForButton({
            article,
            button: params.button,
          })
        : null;
      if (!article || !tweetUrl) {
        this.uiEvents.emit({
          type: "showError",
          errorCategory: "yellow",
          message: "Could not find the X post for this video.",
        });
        return;
      }

      if (!this.globalReader?.getUserId()) {
        throw new Error("You need to be logged in to add notes");
      }

      const tweetEntity = await resolveTweetEntity(this.deps, {
        article,
        tweetUrl,
      });
      const externalId =
        tweetEntity.external_id ?? getContentIdForUrl(tweetUrl);
      const selector = await buildVideoTimestampSelector({
        target: tweetEntity,
        externalId,
        startTime: params.startTime,
        color: this.globalReader.getHighlightColor() ?? 1,
      });

      this.globalReader.cacheEntities([tweetEntity, selector]);
      this.uiEvents.emit({ type: "entityCreated", entity: tweetEntity });
      this.uiEvents.emit({
        type: "sidebarOpen",
        tab: "notes",
        selectorReferenceRouting: params.routing,
        initEditor: {
          "memex-reference": {
            contentId: selector.id,
          },
        },
      });
    } catch (error) {
      this.uiEvents.emit({
        type: "showError",
        errorCategory: "red",
        message: "Failed to add video timestamp: " + (error as Error).message,
      });
    }
  }

  private async handleSummaryButtonClick(
    button: HTMLButtonElement,
    options?: { shiftKey?: boolean },
  ): Promise<void> {
    if (!this.uiEvents) {
      return;
    }

    const article = button.closest("article");
    const tweetUrl = article
      ? resolveTweetUrlForButton({ article, button })
      : null;

    if (!article || !tweetUrl) {
      this.uiEvents.emitDetached({
        type: "showError",
        errorCategory: "yellow",
        message: "Could not find the X post for this video.",
      });
      return;
    }

    const { signal } = this;
    let entity: Awaited<ReturnType<typeof resolveTweetEntity>>;
    try {
      entity = await resolveTweetEntity(this.deps, { article, tweetUrl });
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failure of a summary that the user asked for is reported also after a stop.
      this.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "twitter-video-summary:resolve-tweet-entity",
          errorClass: "red",
        },
      });
      this.uiEvents.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: "Could not load the X post for this video.",
      });
      return;
    }
    if (signal.aborted) {
      return;
    }
    this.globalReader?.cacheEntities([entity]);
    this.uiEvents.emitDetached({
      type: "entityCreated",
      entity,
    });

    this.uiEvents.emitDetached({
      type: "sidebarOpen",
      tab: "summarize",
      selectorReferenceRouting:
        options?.shiftKey === true ? "last-active-editor" : undefined,
      initEditor: {
        "memex-reference": {
          contentId: entity.id,
        },
      },
      instantExecute: options?.shiftKey !== true,
    });

    if (options?.shiftKey !== true) {
      void this.deps.bgModules.onboarding
        .trackSummarizeStart({ url: tweetUrl })
        .catch((error) => {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the onboarding progress is still written after a stop, so its failure is still reported.
          this.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "onboarding X summary progress",
              errorClass: "red",
            },
          });
        });
    }
  }

  private async replaceFallbackIconWithSvg(
    fallbackIcon: HTMLImageElement,
  ): Promise<void> {
    const { signal } = this;
    this.memexLogoSvgPromise ??= this.loadMemexLogoSvg(signal);
    const logo = await this.memexLogoSvgPromise;
    if (signal.aborted || !logo || !fallbackIcon.isConnected) {
      return;
    }

    const svg = logo.cloneNode(true) as SVGSVGElement;
    svg.setAttribute("width", String(fallbackIcon.width));
    svg.setAttribute("height", String(fallbackIcon.height));
    fallbackIcon.replaceWith(svg);
  }

  private async loadMemexLogoSvg(
    signal: AbortSignal,
  ): Promise<SVGSVGElement | null> {
    let logo: SVGSVGElement | null = null;
    const outcome = await runTask({
      name: "loadMemexLogoSvg",
      deps: this.deps,
      signal,
      task: () =>
        Effect.tryPromise({
          try: (requestSignal) =>
            this.deps.assetService.fetchSvg(this.memexLogoUrl, requestSignal),
          catch: (error) => error,
        }).pipe(
          Effect.map((text) => {
            const svg = new DOMParser().parseFromString(
              text,
              "image/svg+xml",
            ).documentElement;
            if (!(svg instanceof SVGSVGElement)) {
              throw new Error("Invalid Memex logo SVG");
            }
            forceSvgWhite(svg);
            logo = svg;
          }),
        ),
    });
    if (signal.aborted || outcome.kind === "interrupted") return null;
    if (outcome.kind !== "success") {
      this.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error: outcome.error,
        options: {
          context: "twitter-video-summary:load-logo",
          errorClass: "yellow",
        },
      });
      this.pendingLogoError = true;
      this.showPendingLogoError();
    }
    return logo;
  }
}
