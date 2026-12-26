import { ICON_EXT_PATH_REGISTRY } from "@/features/icons/utils/constants";
import type { ContentScriptServicesDeps } from "@/features/core/live/services/content-script/types";
import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { buildVideoTimestampSelector } from "@/features/core/utils/video-timestamp-note";
import { isExpectedLoggedOutLoadError } from "@/features/core/utils/is-expected-logged-out-load-error";
import type { WebExtensionServiceInterface } from "@/features/web-extension-api/types";
import { getActionFailureMessage } from "@/features/web-extension-api/utils/invalidated-extension-message";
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
import { resolveTweetEntityEffect } from "../utils/tweet-entity";
import { forceSvgWhite } from "../utils/memex-logo-svg";

const INJECTED_ATTRIBUTE = "data-memex-x-video-summary-injected";
const SUMMARY_BUTTON_LABEL = "Memex video actions";

let previewPlayAnchorCount = 0;

type SelectorReferenceRouting = "new-note" | "last-active-editor";

type XVideoSummaryContentScriptLogicDeps = ContentScriptServicesDeps & {
  assetService: TwitterVideoSummaryAssetServiceInterface;
  services: { webExtension: WebExtensionServiceInterface };
  /** `CSS.supports` of the page. */
  supportsCss: (condition: string) => boolean;
};

interface XVideoSummaryContentScriptState {
  loadLogoState: TaskState;
  loadLogoError: string | null;
}

export class XVideoSummaryContentScriptLogic extends Logic<
  XVideoSummaryContentScriptLogicDeps,
  XVideoSummaryContentScriptState
> {
  private memexLogoUrl: string;
  private uiEvents?: EventEmitter<ExtUIEvent>;
  private errorListener?: AbortSignal;
  private pendingLogoError = false;
  private globalReader?: VideoSummaryGlobalReader;
  private logo: SVGSVGElement | null = null;
  private logoLoad: Promise<void> | null = null;
  private unsubscribeEvents: (() => void) | null = null;

  constructor(deps: XVideoSummaryContentScriptLogicDeps) {
    super({
      deps,
      initialState: { loadLogoState: "pristine", loadLogoError: null },
    });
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
          this.handleSummaryButtonClick(event.targetElement, {
            shiftKey: event.shiftKey,
          });
          return;
        }
        if (event.action === "transcript") {
          this.showTranscript(event.targetElement);
          return;
        }
        if (event.startTime != null) {
          this.addTimestampNote({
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
    this.logo = null;
    this.logoLoad = null;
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
        this.handleSummaryButtonClick(button, { shiftKey: true });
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
        errorCategory: "red",
        message:
          "Could not find the X post for this video. Open the post and try again.",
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
        errorCategory: "red",
        message:
          "Could not find an X video on this page. Open a video and try again.",
      });
      return;
    }

    this.addTimestampNote({
      button,
      startTime: video.currentTime,
      routing,
    });
  }

  private addTimestampNote(params: {
    button: HTMLButtonElement;
    startTime: number;
    routing: SelectorReferenceRouting;
  }): void {
    const { uiEvents } = this;
    if (!uiEvents) {
      return;
    }
    // A script that stops during the lookup opens no sidebar.
    void runTask({
      name: "addTimestampNote",
      deps: this.deps,
      signal: this.signal,
      task: () => this.addTimestampNoteEffect(params, uiEvents),
    });
  }

  private addTimestampNoteEffect(
    params: {
      button: HTMLButtonElement;
      startTime: number;
      routing: SelectorReferenceRouting;
    },
    uiEvents: EventEmitter<ExtUIEvent>,
  ): Effect.Effect<void> {
    const { signal } = this;
    // A missing sign-in is for the person to correct, so it is not reported.
    const showLoggedOut = () =>
      uiEvents.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: "Sign in to Memex, then add the timestamp.",
      });
    return Effect.gen({ self: this }, function* () {
      const article = params.button.closest("article");
      const tweetUrl = yield* Effect.try({
        try: () =>
          article &&
          resolveTweetUrlForButton({ article, button: params.button }),
        catch: (error) => error,
      });
      if (!article || !tweetUrl) {
        uiEvents.emitDetached({
          type: "showError",
          errorCategory: "red",
          message:
            "Could not find the X post for this video. Open the post and try again.",
        });
        return;
      }

      const { globalReader } = this;
      if (!globalReader?.getUserId()) {
        showLoggedOut();
        return;
      }

      const tweetEntity = yield* resolveTweetEntityEffect(this.deps, {
        article,
        tweetUrl,
      });
      const selector = yield* Effect.tryPromise({
        try: () =>
          buildVideoTimestampSelector({
            target: tweetEntity,
            externalId: tweetEntity.external_id ?? getContentIdForUrl(tweetUrl),
            startTime: params.startTime,
            color: globalReader.getHighlightColor() ?? 1,
          }),
        catch: (error) => error,
      });

      globalReader.cacheEntities([tweetEntity, selector]);
      uiEvents.emitDetached({ type: "entityCreated", entity: tweetEntity });
      uiEvents.emitDetached({
        type: "sidebarOpen",
        tab: "notes",
        selectorReferenceRouting: params.routing,
        initEditor: {
          "memex-reference": {
            contentId: selector.id,
          },
        },
      });
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          if (isExpectedLoggedOutLoadError(error)) {
            showLoggedOut();
            return;
          }
          this.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "twitter-video-summary:add-timestamp-note",
              errorClass: "red",
            },
          });
          uiEvents.emitDetached({
            type: "showError",
            errorCategory: "red",
            message: getActionFailureMessage(
              this.deps.services.webExtension,
              "Could not add the video timestamp. Try again.",
            ),
          });
        }),
      ),
    );
  }

  private handleSummaryButtonClick(
    button: HTMLButtonElement,
    options?: { shiftKey?: boolean },
  ): void {
    const { uiEvents } = this;
    if (!uiEvents) {
      return;
    }

    const article = button.closest("article");
    const tweetUrl = article
      ? resolveTweetUrlForButton({ article, button })
      : null;

    if (!article || !tweetUrl) {
      uiEvents.emitDetached({
        type: "showError",
        errorCategory: "red",
        message:
          "Could not find the X post for this video. Open the post and try again.",
      });
      return;
    }

    void runTask({
      name: "openSummary",
      deps: this.deps,
      signal: this.signal,
      task: () =>
        this.openSummaryEffect({
          article,
          tweetUrl,
          uiEvents,
          asReference: options?.shiftKey === true,
        }),
    });
  }

  private openSummaryEffect({
    article,
    tweetUrl,
    uiEvents,
    asReference,
  }: {
    article: Element;
    tweetUrl: string;
    uiEvents: EventEmitter<ExtUIEvent>;
    asReference: boolean;
  }): Effect.Effect<void> {
    const { signal } = this;
    return Effect.gen({ self: this }, function* () {
      const entity = yield* resolveTweetEntityEffect(this.deps, {
        article,
        tweetUrl,
      });
      this.globalReader?.cacheEntities([entity]);
      uiEvents.emitDetached({ type: "entityCreated", entity });
      uiEvents.emitDetached({
        type: "sidebarOpen",
        tab: "summarize",
        selectorReferenceRouting: asReference
          ? "last-active-editor"
          : undefined,
        initEditor: {
          "memex-reference": {
            contentId: entity.id,
          },
        },
        instantExecute: !asReference,
      });

      if (!asReference) {
        yield* this.trackSummaryStartEffect(tweetUrl);
      }
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          this.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "twitter-video-summary:resolve-tweet-entity",
              errorClass: "red",
            },
          });
          uiEvents.emitDetached({
            type: "showError",
            errorCategory: "red",
            message: getActionFailureMessage(
              this.deps.services.webExtension,
              "Could not load the X post for this video. Try again.",
            ),
          });
        }),
      ),
    );
  }

  /** The onboarding progress of an opened summary is written also after a stop. */
  private trackSummaryStartEffect(tweetUrl: string): Effect.Effect<void> {
    const { bgModules } = this.deps;
    return Effect.uninterruptible(
      Effect.tryPromise({
        try: () => bgModules.onboarding.trackSummarizeStart({ url: tweetUrl }),
        catch: (error) => error,
      }).pipe(
        Effect.asVoid,
        Effect.catch((error) =>
          Effect.sync(() =>
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: report a failed onboarding progress write even after the content script stops.
            bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "onboarding X summary progress",
                errorClass: "red",
              },
            }),
          ),
        ),
      ),
    );
  }

  private async replaceFallbackIconWithSvg(
    fallbackIcon: HTMLImageElement,
  ): Promise<void> {
    const { signal } = this;
    this.logoLoad ??= this.executeTask("loadLogo", () => this.loadLogoEffect());
    await this.logoLoad;
    if (signal.aborted || !this.logo || !fallbackIcon.isConnected) {
      return;
    }

    const svg = this.logo.cloneNode(true) as SVGSVGElement;
    svg.setAttribute("width", String(fallbackIcon.width));
    svg.setAttribute("height", String(fallbackIcon.height));
    fallbackIcon.replaceWith(svg);
  }

  private loadLogoEffect(): Effect.Effect<void, Error> {
    const { signal } = this;
    return Effect.gen({ self: this }, function* () {
      const text = yield* this.deps.assetService.fetchSvg(this.memexLogoUrl);
      const svg = new DOMParser().parseFromString(
        text,
        "image/svg+xml",
      ).documentElement;
      if (!(svg instanceof SVGSVGElement)) {
        return yield* Effect.fail(new Error("Invalid Memex logo SVG"));
      }
      forceSvgWhite(svg);
      this.logo = svg;
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          this.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "twitter-video-summary:load-logo",
              errorClass: "yellow",
            },
          });
          this.pendingLogoError = true;
          this.showPendingLogoError();
        }),
      ),
    );
  }
}
