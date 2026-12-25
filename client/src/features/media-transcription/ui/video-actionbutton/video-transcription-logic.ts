import { Cause, Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { Logic } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { CSContextType } from "@/features/core/live/content-script/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { VideoMetadata } from "@app/common/features/media-transcription/types";
import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { attachUiStylesToShadowRoot } from "@/features/ui-theme/utils/shadow-root-styles";
import { ICON_EXT_PATH_REGISTRY } from "@/features/icons/utils/constants";
import {
  findSocialPageVideos,
  getSocialVideoPostTypeForHost,
  isSocialVideoPostUrl,
  isTranscribedSocialVideoPostType,
  pickActiveVideo,
  resolveSocialPostUrlForVideo,
  type SocialPageVideo,
  type SocialVideoPostType,
} from "@/features/social-media/utils/social-post-video";
import { getActionFailureMessage } from "@/features/web-extension-api/utils/invalidated-extension-message";
import { buildVideoTimestampSelector } from "@/features/core/utils/video-timestamp-note";

const VIDEO_OVERLAY_SIZE_PX = 32;
const VIDEO_OVERLAY_INSET_PX = 10;
const VIDEO_OVERLAY_ICON_SIZE_PX = 18;
const VIDEO_SCAN_INTERVAL_MS = 2000;
const IN_PAGE_UI_HOST_ID = "memex-in-page-ui-host";

const attempt = <A>(run: () => A) =>
  Effect.try({ try: run, catch: (error) => error });

type SelectorReferenceRouting = "new-note" | "last-active-editor";

interface VideoOverlay extends SocialPageVideo {
  overlay: HTMLElement;
  removeListeners: () => void;
}

export interface VideoTranscriptionLogicState {}

export type VideoTranscriptionLogicDependencies = Pick<
  CSContextType,
  "events" | "services" | "bgModules" | "globalLogic"
>;

/**
 * Puts a Memex button in the top-right corner of post videos on social sites
 * (other than X, which has its own button in the player controls). The button
 * opens the shared video action menu.
 */
export class VideoTranscriptionLogic extends Logic<
  VideoTranscriptionLogicDependencies,
  VideoTranscriptionLogicState
> {
  private postType: SocialVideoPostType | null = null;
  private observer: MutationObserver | null = null;
  private scanInterval: ReturnType<typeof setInterval> | null = null;
  private overlays = new Map<HTMLVideoElement, VideoOverlay>();
  private scanFrame: number | null = null;
  private readonly videoAction = new LatestRequest(() => this.signal);

  constructor(deps: VideoTranscriptionLogicDependencies) {
    super({ deps, initialState: {} });
  }

  protected async onInitialize() {
    this.postType = getSocialVideoPostTypeForHost(window.location.hostname);
    if (!this.postType || !document.body) {
      return;
    }

    this.listen(this.deps.events, this.handleEvent);

    this.observer = new MutationObserver(this.scheduleScan);
    this.observer.observe(document.body, { childList: true, subtree: true });
    // Reddit renders videos inside player shadow roots, which the
    // observer can't see, so also rescan periodically.
    this.scanInterval = setInterval(this.scheduleScan, VIDEO_SCAN_INTERVAL_MS);
    window.addEventListener("scroll", this.updateOverlayPositions, {
      passive: true,
      capture: true,
    });
    window.addEventListener("resize", this.updateOverlayPositions, {
      passive: true,
    });
    this.scanVideos();
  }

  protected async onCleanup() {
    this.observer?.disconnect();
    this.observer = null;
    if (this.scanFrame != null) {
      cancelAnimationFrame(this.scanFrame);
      this.scanFrame = null;
    }
    if (this.scanInterval != null) {
      clearInterval(this.scanInterval);
      this.scanInterval = null;
    }
    window.removeEventListener("scroll", this.updateOverlayPositions, {
      capture: true,
    });
    window.removeEventListener("resize", this.updateOverlayPositions);
    for (const entry of this.overlays.values()) {
      this.removeOverlay(entry);
    }
    this.overlays.clear();
  }

  private handleEvent = (event: ExtUIEvent) => {
    if (event.type === "videoActionRequested") {
      const entry = this.findOverlayEntry(event.targetElement);
      if (!entry) {
        return;
      }
      entry.overlay.style.display = "none";
      if (event.action === "ask") {
        void this.ask(entry, event.shiftKey === true);
      } else if (event.action === "transcript") {
        this.showTranscript(entry);
      } else if (event.startTime != null) {
        void this.addTimestampNote(entry, event.startTime, "new-note");
      }
      return;
    }

    if (event.type === "videoTimestampReferenceRequested") {
      const entry = pickActiveVideo([...this.overlays.values()]);
      if (!entry || !Number.isFinite(entry.video.currentTime)) {
        this.showError(
          "Could not find a video on this page. Open a video and try again.",
        );
        return;
      }
      void this.addTimestampNote(entry, entry.video.currentTime, event.routing);
    }
  };

  private scheduleScan = () => {
    if (this.scanFrame != null) {
      return;
    }
    this.scanFrame = requestAnimationFrame(() => {
      this.scanFrame = null;
      this.scanVideos();
    });
  };

  private scanVideos = () => {
    // These sites navigate without page loads, so re-check on every scan.
    const isPostPage = isSocialVideoPostUrl(window.location.href);
    for (const entry of Array.from(this.overlays.values())) {
      if (
        !isPostPage ||
        !entry.anchor.isConnected ||
        !entry.video.isConnected
      ) {
        this.removeOverlay(entry);
        this.overlays.delete(entry.video);
      }
    }

    if (!isPostPage) {
      return;
    }

    for (const pageVideo of findSocialPageVideos(document)) {
      if (!this.overlays.has(pageVideo.video)) {
        this.addOverlay(pageVideo);
      }
    }
  };

  private addOverlay(pageVideo: SocialPageVideo) {
    const overlay = document.createElement("div");
    overlay.className = "memex-video-overlay";
    overlay.setAttribute("role", "button");
    overlay.setAttribute("aria-label", "Memex video actions");
    overlay.title = "Memex video actions";
    // `all: initial` and the shadow root below keep the host site's CSS
    // from resizing or shifting the button and its icon.
    overlay.style.cssText = `
            all: initial;
            box-sizing: border-box;
            position: fixed;
            width: ${VIDEO_OVERLAY_SIZE_PX}px;
            height: ${VIDEO_OVERLAY_SIZE_PX}px;
            display: none;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            z-index: 2147483647;
            transition: opacity 0.2s ease;
            pointer-events: auto;
        `;

    const icon = document.createElement("img");
    icon.alt = "";
    icon.src = this.deps.services.webExtension.getRuntimeUrl(
      ICON_EXT_PATH_REGISTRY.memexLogoSolid ?? "",
    );
    icon.style.cssText = `
            display: block;
            width: ${VIDEO_OVERLAY_ICON_SIZE_PX}px;
            height: ${VIDEO_OVERLAY_ICON_SIZE_PX}px;
            margin: 0;
            padding: 0;
            object-fit: contain;
            pointer-events: none;
            user-select: none;
        `;
    const shadowRoot = overlay.attachShadow({ mode: "open" });
    attachUiStylesToShadowRoot(shadowRoot);
    const surface = document.createElement("span");
    surface.className =
      "flex size-full items-center justify-center rounded-full border bg-background text-foreground";
    surface.appendChild(icon);
    shadowRoot.appendChild(surface);

    const entry: VideoOverlay = {
      ...pageVideo,
      overlay,
      removeListeners: () => {},
    };
    const trigger = this.findHoverTrigger(pageVideo.anchor);

    const show = () => {
      // Only offer actions for videos that belong to a post we can find.
      if (!this.resolvePostUrl(entry)) {
        return;
      }
      overlay.style.display = "flex";
      this.positionOverlay(entry);
    };
    const hide = (event: MouseEvent) => {
      const relatedTarget = event.relatedTarget;
      if (
        relatedTarget instanceof Node &&
        (trigger.contains(relatedTarget) || overlay.contains(relatedTarget))
      ) {
        return;
      }
      // Keep the button while the pointer moves into the action menu,
      // which is anchored to it.
      if (
        relatedTarget instanceof Element &&
        relatedTarget.closest(`#${IN_PAGE_UI_HOST_ID}`)
      ) {
        return;
      }
      overlay.style.display = "none";
    };
    const handleClick = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const currentTime = entry.video.currentTime;
      this.deps.events.emitDetached({
        type: "videoActionMenuRequested",
        targetElement: overlay,
        video: entry.video,
        startTime: Number.isFinite(currentTime) ? currentTime : null,
        placement: "bottom-end",
        canShowTranscript: isTranscribedSocialVideoPostType(
          this.postType ?? undefined,
        ),
      });
    };

    trigger.addEventListener("mouseover", show);
    trigger.addEventListener("mouseout", hide);
    overlay.addEventListener("mouseout", hide);
    overlay.addEventListener("click", handleClick);
    entry.removeListeners = () => {
      trigger.removeEventListener("mouseover", show);
      trigger.removeEventListener("mouseout", hide);
      overlay.removeEventListener("mouseout", hide);
      overlay.removeEventListener("click", handleClick);
    };

    document.body.appendChild(overlay);
    this.overlays.set(pageVideo.video, entry);
  }

  /**
   * Sites often layer controls above the video, so listen for hover on the
   * nearest positioned container around it.
   */
  private findHoverTrigger(anchor: HTMLElement): HTMLElement {
    let trigger = anchor;
    let current = anchor.parentElement;
    for (let i = 0; i < 5 && current; i++) {
      if (window.getComputedStyle(current).position !== "static") {
        trigger = current;
      }
      current = current.parentElement;
    }
    return trigger;
  }

  private removeOverlay(entry: VideoOverlay) {
    entry.removeListeners();
    entry.overlay.remove();
  }

  private updateOverlayPositions = () => {
    for (const entry of this.overlays.values()) {
      if (entry.overlay.style.display !== "none") {
        this.positionOverlay(entry);
      }
    }
  };

  private positionOverlay(entry: VideoOverlay) {
    const rect = entry.anchor.getBoundingClientRect();
    if (
      rect.width === 0 ||
      rect.height === 0 ||
      rect.bottom < 0 ||
      rect.top > window.innerHeight ||
      rect.right < 0 ||
      rect.left > window.innerWidth
    ) {
      entry.overlay.style.display = "none";
      return;
    }
    entry.overlay.style.top = `${rect.top + VIDEO_OVERLAY_INSET_PX}px`;
    entry.overlay.style.left = `${
      rect.right - VIDEO_OVERLAY_SIZE_PX - VIDEO_OVERLAY_INSET_PX
    }px`;
  }

  private findOverlayEntry(target: HTMLElement): VideoOverlay | null {
    for (const entry of this.overlays.values()) {
      if (entry.overlay === target) {
        return entry;
      }
    }
    return null;
  }

  private showTranscript(entry: VideoOverlay) {
    const url = this.resolvePostUrl(entry);
    if (!url) {
      this.showError(
        "Could not find the post for this video. Open the post and try again.",
      );
      return;
    }
    this.deps.events.emitDetached({
      type: "sidebarOpen",
      route: "transcript",
      mode: "sidebar",
      forceOpen: true,
      readerContent: { type: "social-video-transcript", sourceUrl: url },
    });
  }

  private resolvePostUrl(entry: VideoOverlay): string | null {
    return resolveSocialPostUrlForVideo({
      anchor: entry.anchor,
      pageUrl: window.location.href,
    });
  }

  /**
   * Finds the saved post of a video, or makes an unsaved one. It is null when
   * the account changed, because the answer belongs to the previous account.
   */
  private resolvePostEntity(
    entry: VideoOverlay,
    signal: AbortSignal,
  ): Effect.Effect<ContentEntity | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const type = this.postType;
      const post = yield* attempt(() => {
        const url = this.resolvePostUrl(entry);
        return url
          ? {
              url,
              externalId: getContentIdForUrl(url),
              normalizedUrl: normalizeUrl(url),
            }
          : null;
      });
      if (signal.aborted) return null;
      if (!post || !type) {
        this.showError(
          "Could not find the post for this video. Open the post and try again.",
        );
        return null;
      }
      const { url, externalId, normalizedUrl } = post;
      const { globalLogic } = this.deps;
      const userId = globalLogic.state.user?.id;
      const { page } = yield* Effect.tryPromise({
        try: () =>
          this.deps.bgModules.pageInteractions.getContentInfoByExternalId({
            externalId,
            normalizedUrl,
          }),
        catch: (error) => error,
      });
      if (signal.aborted) return null;
      if (globalLogic.state.user?.id !== userId) return null;

      let entity: ContentEntity;
      if (page?.type === type) {
        entity = { ...page, unsaved: false };
      } else {
        const now = Date.now();
        const id = yield* Effect.tryPromise({
          try: () => mapSharedContentIdDeterministic({ type, externalId }),
          catch: (error) => error,
        });
        if (signal.aborted) return null;
        if (globalLogic.state.user?.id !== userId) return null;
        // The server fills in the remaining fields when a note or chat
        // saves a reference to this post.
        const provisional: Pick<
          ContentEntity,
          | "id"
          | "external_id"
          | "type"
          | "url"
          | "tag_ids"
          | "created_at"
          | "updated_at"
          | "unsaved"
        > & { type: SocialVideoPostType } = {
          id,
          external_id: externalId,
          type,
          url,
          tag_ids: [],
          created_at: now,
          updated_at: now,
          unsaved: true,
        };
        entity = provisional as Extract<
          ContentEntity,
          { type: SocialVideoPostType }
        >;
      }
      yield* attempt(() => {
        globalLogic.addContentEntitiesToCache([entity]);
        this.deps.events.emitDetached({ type: "entityCreated", entity });
      });
      return entity;
    });
  }

  /** Runs an action of the video menu. A newer action replaces it. */
  private async runVideoAction({
    name,
    failureMessage,
    action,
  }: {
    name: string;
    failureMessage: string;
    action: (signal: AbortSignal) => Effect.Effect<void, unknown>;
  }): Promise<void> {
    const signal = this.videoAction.start();
    const userId = this.deps.globalLogic.state.user?.id;
    await runTask({
      name,
      signal,
      deps: this.deps,
      task: () =>
        action(signal).pipe(
          Effect.tapCause((cause) =>
            Effect.sync(() => {
              if (signal.aborted || Cause.hasInterruptsOnly(cause)) return;
              this.deps.bgModules.errorHandling.events.emitDetached({
                type: "captureError",
                error: Cause.squash(cause),
                options: {
                  context: `video-transcription:${name}`,
                  errorClass: "red",
                },
              });
              if (this.deps.globalLogic.state.user?.id !== userId) return;
              this.showError(
                getActionFailureMessage(
                  this.deps.services.webExtension,
                  failureMessage,
                ),
              );
            }),
          ),
        ),
    });
  }

  private ask(entry: VideoOverlay, shiftKey: boolean) {
    return this.runVideoAction({
      name: "ask",
      failureMessage: "Could not open the video in the chat. Try again.",
      action: (signal) => this.askEffect({ entry, shiftKey, signal }),
    });
  }

  private askEffect({
    entry,
    shiftKey,
    signal,
  }: {
    entry: VideoOverlay;
    shiftKey: boolean;
    signal: AbortSignal;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const entity = yield* this.resolvePostEntity(entry, signal);
      if (signal.aborted || !entity) return;
      this.deps.events.emitDetached({
        type: "sidebarOpen",
        tab: "summarize",
        initEditor: {
          "memex-reference": {
            contentId: entity.id,
          },
        },
        instantExecute: !shiftKey,
      });
    });
  }

  private addTimestampNote(
    entry: VideoOverlay,
    startTime: number,
    routing: SelectorReferenceRouting,
  ) {
    return this.runVideoAction({
      name: "addTimestampNote",
      failureMessage: "Could not add the video timestamp. Try again.",
      action: (signal) =>
        this.addTimestampNoteEffect({ entry, startTime, routing, signal }),
    });
  }

  private addTimestampNoteEffect({
    entry,
    startTime,
    routing,
    signal,
  }: {
    entry: VideoOverlay;
    startTime: number;
    routing: SelectorReferenceRouting;
    signal: AbortSignal;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { globalLogic } = this.deps;
      const userId = globalLogic.state.user?.id;
      if (!userId) {
        this.showError("Sign in to Memex, then add the timestamp.");
        return;
      }
      const entity = yield* this.resolvePostEntity(entry, signal);
      if (signal.aborted || !entity) return;
      const selector = yield* Effect.tryPromise({
        try: () =>
          buildVideoTimestampSelector({
            target: entity,
            externalId: entity.external_id ?? entity.id,
            startTime,
            color:
              globalLogic.plugins.settings.state.settings?.highlightColors
                .localConfig.defaultColor ?? 1,
          }),
        catch: (error) => error,
      });
      if (signal.aborted || globalLogic.state.user?.id !== userId) return;
      yield* attempt(() => {
        globalLogic.addContentEntitiesToCache([selector]);
        this.deps.events.emitDetached({
          type: "sidebarOpen",
          tab: "notes",
          selectorReferenceRouting: routing,
          initEditor: {
            "memex-reference": {
              contentId: selector.id,
            },
          },
        });
      });
    });
  }

  private showError(message: string) {
    this.deps.events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message,
    });
  }
}
