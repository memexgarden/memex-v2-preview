import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type {
  HighlightAnimatorExportFormat,
  HighlightAnimatorStyle,
} from "./export";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import {
  ANIMATION_STYLES,
  DEFAULT_PAGE_FRAME_SIZE,
  DEFAULT_SPEED_DURATION_MS,
  getExportOptions,
  getInitialAnimatorState,
  MARKUP_LAYER_MODES,
} from "./animator-options";
import type {
  AnimationStyleConfig,
  DragMode,
  ExportOption,
  FrameRect,
  HighlightAnimatorLogicDependencies,
  HighlightAnimatorLogicState,
  MarkupLayerMode,
  MarkupLayerModeConfig,
  PageFrameSize,
} from "./animator-types";
import {
  clampPageFrameSize,
  createFrameId,
  getFrameExportSize,
  getMobilePageFrameSize,
  getSliderValueFromSpeedDuration,
  getSpeedDurationFromSliderValue,
  normalizeHexColor,
  normalizeWebsiteUrl,
} from "./animator-utils";
import { download } from "../utils/download";
import { exportFrameEffect, loadExportModule } from "./export-frame-effect";
import { captureFrameFromSameOriginIframe } from "./frame-capture";
import {
  getDraggedFrame,
  getResizedPageFrame,
  type DragState,
  type PageFrameDragState,
  type PointerDragEvent,
} from "./frame-drag";
import {
  buildFrameSrcDoc,
  buildProxyFrameUrl,
  buildProxyHtmlFetchUrl,
} from "./frame-proxy";
import {
  cloneHighlightAnimatorSelection,
  getDocumentSelection,
  getFrameCropRect,
  isCropInsideIframe,
  listenToFrameSelection,
  recreateSelectionFromSynthetic,
  type HighlightAnimatorFrameCapture,
  type HighlightAnimatorSelection,
} from "./frame-selection";
import { removeLivePreviewOverlay } from "./live-preview-dom";
import { renderLivePreviewOverlay } from "./live-preview-overlay";

export class HighlightAnimatorLogic extends Logic<
  { initialInputs: HighlightAnimatorLogicDependencies },
  HighlightAnimatorLogicState
> {
  readonly iframeRef: { current: HTMLIFrameElement | null } = {
    current: null,
  };
  readonly surfaceRef: { current: HTMLDivElement | null } = { current: null };
  private dragState: DragState | null = null;
  private pageFrameDragState: PageFrameDragState | null = null;
  private activeFrameId = createFrameId();
  private isLivePreviewVisible = false;
  private selection: HighlightAnimatorSelection = {
    text: "",
    rects: [],
  };
  private frameLoadRequest = new LatestRequest(this.signal);
  private cleanupDirectSelectionListener: (() => void) | null = null;
  private previewReplayTimer: number | null = null;
  constructor(deps: { initialInputs: HighlightAnimatorLogicDependencies }) {
    super({
      deps,

      initialState: getInitialAnimatorState(),
    });
  }
  protected async onInitialize(): Promise<void> {
    this.frameLoadRequest = new LatestRequest(this.signal);
    const initialUrl = normalizeWebsiteUrl(this.state.urlInput);
    if (initialUrl) {
      this.setState({
        loadedUrl: initialUrl,
        urlInput: initialUrl,
      });
      this.loadProxyFrame();
    }
    let failure:
      | {
          error: unknown;
        }
      | undefined;
    void this.executeTask("loadVideoSupport", () =>
      this.loadVideoSupportEffect().pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            failure = { error };
          }),
        ),
      ),
    ).then(() => {
      if (failure) throw failure.error;
    });
  }
  private loadVideoSupportEffect(): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { getVideoExportSupport } = yield* loadExportModule;
      this.setState({
        videoSupport: getVideoExportSupport(this.currentInputs.exportMedia),
      });
    });
  }
  protected async onCleanup(): Promise<void> {
    this.disconnectAnimator();
  }
  private disconnectAnimator = (): void => {
    this.frameLoadRequest.cancel();
    this.cleanupDirectSelectionListener?.();
    this.cleanupDirectSelectionListener = null;
    if (this.previewReplayTimer != null) {
      window.clearTimeout(this.previewReplayTimer);
      this.previewReplayTimer = null;
    }
    this.clearLivePreview();
  };
  readonly animationStyles: AnimationStyleConfig[] = ANIMATION_STYLES;
  readonly markupLayerModes: MarkupLayerModeConfig[] = MARKUP_LAYER_MODES;
  get proxyFrameUrl(): string | null {
    return this.getProxyFrameUrl(this.state);
  }
  getProxyFrameUrl(
    state: Readonly<HighlightAnimatorLogicState>,
  ): string | null {
    return state.loadedUrl
      ? buildProxyFrameUrl(
          state.loadedUrl,
          this.activeFrameId,
          this.currentInputs.publicOrigin,
        )
      : null;
  }
  get proxyHtmlFetchUrl(): string | null {
    if (import.meta.env.PROD) return this.proxyFrameUrl;
    return this.state.loadedUrl
      ? buildProxyHtmlFetchUrl(this.state.loadedUrl, this.activeFrameId)
      : null;
  }
  get proxyFrameSrcDoc(): string | null {
    return this.getProxyFrameSrcDoc(this.state);
  }
  getProxyFrameSrcDoc(
    state: Readonly<HighlightAnimatorLogicState>,
  ): string | null {
    const proxyFrameUrl = this.getProxyFrameUrl(state);
    return state.proxyFrameHtml && proxyFrameUrl
      ? buildFrameSrcDoc(state.proxyFrameHtml, proxyFrameUrl)
      : null;
  }
  get exportOptions(): ExportOption[] {
    return this.getExportOptions(this.state);
  }
  getExportOptions(
    state: Readonly<HighlightAnimatorLogicState>,
  ): ExportOption[] {
    return getExportOptions(state.videoSupport);
  }
  getColorHexError(colorHexInput: string): string | null {
    return colorHexInput.trim() && !normalizeHexColor(colorHexInput)
      ? "Enter a valid hex color."
      : null;
  }
  getTextColorHexError(textColorHexInput: string): string | null {
    return textColorHexInput.trim() && !normalizeHexColor(textColorHexInput)
      ? "Enter a valid hex color."
      : null;
  }
  getSpeedSliderValue(speedDurationMs: number): number {
    return getSliderValueFromSpeedDuration(speedDurationMs);
  }
  getSpeedLabel(speedDurationMs: number): string {
    return `${(DEFAULT_SPEED_DURATION_MS / speedDurationMs).toFixed(1)}x`;
  }
  get isTextColorPickerOpen(): boolean {
    return this.state.isTextColorPickerOpen;
  }
  setUrlInput = (urlInput: string): void => {
    this.setState({
      urlInput,
    });
  };
  setIsColorPickerOpen = (isColorPickerOpen: boolean): void => {
    this.setState({
      isColorPickerOpen,
    });
  };
  setIsTextColorPickerOpen = (isTextColorPickerOpen: boolean): void => {
    this.setState({
      isTextColorPickerOpen,
    });
  };
  loadUrl = (event?: { preventDefault: () => void }): void => {
    event?.preventDefault();
    const normalizedUrl = normalizeWebsiteUrl(this.state.urlInput);
    if (!normalizedUrl) {
      this.setState({
        urlError: "Paste a valid public website URL.",
      });
      return;
    }
    this.activeFrameId = createFrameId();
    this.selection = {
      text: "",
      rects: [],
    };
    this.cleanupDirectSelectionListener?.();
    this.cleanupDirectSelectionListener = null;
    this.clearLivePreview();
    this.setState({
      loadedUrl: normalizedUrl,
      urlInput: normalizedUrl,
      urlError: null,
      isFrameLoaded: false,
      proxyFrameHtml: null,
      frameLoadError: null,
      pageFrameSize: DEFAULT_PAGE_FRAME_SIZE,
      exportError: null,
    });
    this.loadProxyFrame();
  };
  setColor = (nextColor: string): void => {
    const color = normalizeHexColor(nextColor);
    if (!color) return;
    this.setState({
      color,
      colorHexInput: color,
    });
    this.scheduleReactivePreview();
  };
  setColorHexInput = (colorHexInput: string): void => {
    const color = normalizeHexColor(colorHexInput);
    this.setState(
      color
        ? {
            colorHexInput,
            color,
          }
        : {
            colorHexInput,
          },
    );
    if (color) this.scheduleReactivePreview();
  };
  setTextColor = (nextColor: string): void => {
    const textColor = normalizeHexColor(nextColor);
    if (!textColor) return;
    this.setState({
      textColor,
      textColorHexInput: textColor,
    });
    this.scheduleReactivePreview();
  };
  selectColorOption = (
    colorId: number,
    options: ReadonlyArray<{ id: string; value: string }>,
  ): void => {
    const selectedOption = options.find(
      (option) => Number(option.id) === colorId,
    );
    if (selectedOption) {
      this.setColor(selectedOption.value);
    }
    this.setIsColorPickerOpen(false);
  };
  selectTextColorOption = (
    colorId: number,
    options: ReadonlyArray<{ id: string; value: string }>,
  ): void => {
    const selectedOption = options.find(
      (option) => Number(option.id) === colorId,
    );
    if (selectedOption) {
      this.setTextColor(selectedOption.value);
    }
    this.setIsTextColorPickerOpen(false);
  };
  setTextColorHexInput = (textColorHexInput: string): void => {
    const textColor = normalizeHexColor(textColorHexInput);
    this.setState(
      textColor
        ? {
            textColorHexInput,
            textColor,
          }
        : {
            textColorHexInput,
          },
    );
    if (textColor) this.scheduleReactivePreview();
  };
  onFrameLoad = (): void => {
    this.setState({
      isFrameLoaded: true,
    });
    this.installDirectSelectionListener();
  };
  startFrameDrag = (event: PointerDragEvent, mode: DragMode): void => {
    if (!this.surfaceRef.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    this.dragState = {
      mode,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startFrame: this.state.frame,
    };
  };
  updateFrameDrag = (event: PointerDragEvent): void => {
    const dragState = this.dragState;
    const surface = this.surfaceRef.current;
    if (!dragState || !surface || dragState.pointerId !== event.pointerId)
      return;
    this.setState({ frame: getDraggedFrame({ dragState, event, surface }) });
    this.scheduleReactivePreview();
  };
  stopFrameDrag = (event: PointerDragEvent): void => {
    if (this.dragState?.pointerId === event.pointerId) this.dragState = null;
  };
  startPageFrameResize = (event: PointerDragEvent): void => {
    if (!this.surfaceRef.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    this.pageFrameDragState = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startSize: this.state.pageFrameSize,
    };
  };
  updatePageFrameResize = (event: PointerDragEvent): void => {
    const dragState = this.pageFrameDragState;
    const surface = this.surfaceRef.current;
    if (!dragState || !surface || dragState.pointerId !== event.pointerId)
      return;
    this.setState({
      pageFrameSize: getResizedPageFrame({ dragState, event, surface }),
    });
  };
  stopPageFrameResize = (event: PointerDragEvent): void => {
    if (this.pageFrameDragState?.pointerId === event.pointerId) {
      this.pageFrameDragState = null;
    }
  };
  setMobilePageFrameSize = (): void => {
    const surface = this.surfaceRef.current;
    this.setState({
      pageFrameSize: surface
        ? getMobilePageFrameSize(surface)
        : clampPageFrameSize({
            width: 45,
            height: 100,
          }),
    });
  };
  setSpeedFromSliderValue = (nextValue: number): void => {
    this.setState({
      speedDurationMs: getSpeedDurationFromSliderValue(nextValue),
    });
    this.scheduleReactivePreview();
  };
  setStyle = (style: HighlightAnimatorStyle): void => {
    this.setState({
      style,
    });
    if (this.state.loadedUrl) {
      this.setState({
        exportError: null,
      });
      this.renderLivePreview(
        this.state.speedDurationMs,
        style,
        this.state.markupLayerMode,
      );
    }
  };
  setMarkupLayerMode = (markupLayerMode: MarkupLayerMode): void => {
    this.setState({
      markupLayerMode,
    });
    if (this.state.loadedUrl) {
      this.setState({
        exportError: null,
      });
      this.renderLivePreview(
        this.state.speedDurationMs,
        this.state.style,
        markupLayerMode,
      );
    }
  };
  exportAnimation = async (
    format: HighlightAnimatorExportFormat,
  ): Promise<void> => {
    const sourceUrl = this.state.loadedUrl;
    const surface = this.surfaceRef.current;
    if (!sourceUrl || !surface) {
      this.setState({
        exportError: "Load a page before exporting.",
      });
      return;
    }
    const option = this.exportOptions.find((item) => item.id === format);
    if (option?.isSupported === false) {
      this.setState({
        exportError: `${option.label} export is not supported by this browser.`,
      });
      return;
    }
    await this.executeTask("export", () =>
      exportFrameEffect({
        format,
        sourceUrl,
        onStart: () => this.setState({ exportFormat: format }),
        captureFrame: () =>
          this.requestFrameCapture(
            getFrameExportSize(surface, this.state.frame),
          ),
        getSettings: () => this.state,
        exportMedia: this.currentInputs.exportMedia,
      }),
    );
  };
  private clearLivePreview(): void {
    try {
      const frameDocument = this.iframeRef.current?.contentDocument;
      if (frameDocument) removeLivePreviewOverlay(frameDocument);
    } catch {
      // The preview is best-effort cleanup for the controlled iframe.
    }
    this.isLivePreviewVisible = false;
  }
  private loadProxyFrame(): void {
    const proxyHtmlFetchUrl = this.proxyHtmlFetchUrl;
    const signal = this.frameLoadRequest.start();
    if (!proxyHtmlFetchUrl) {
      this.setState({
        proxyFrameHtml: null,
        frameLoadError: null,
        frameLoadState: "pristine",
      });
      this.clearLivePreview();
      return;
    }
    this.setState({
      frameLoadState: "running",
      isFrameLoaded: false,
      proxyFrameHtml: null,
      frameLoadError: null,
    });
    this.clearLivePreview();
    void runTask({
      name: "loadProxyFrame",
      deps: this.deps,
      signal,
      task: () => this.loadProxyFrameEffect(proxyHtmlFetchUrl),
    });
  }
  private loadProxyFrameEffect(url: string): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const page = yield* download({
        request: (signal) =>
          this.currentInputs.proxy.fetchFrameHtml(url, signal),
        read: (response) =>
          Effect.tryPromise({
            try: () => response.text(),
            catch: (error) => error,
          }).pipe(
            Effect.map((text) => ({
              text,
              ok: response.ok,
              status: response.status,
            })),
          ),
      });
      if (!page.ok)
        return yield* Effect.fail(
          new Error(page.text || `Reader proxy returned ${page.status}.`),
        );
      return page.text;
    }).pipe(
      Effect.mapError((error) =>
        error instanceof Error
          ? error.message
          : "Could not load the website page.",
      ),
      Effect.match({
        onSuccess: (proxyFrameHtml) =>
          this.setState({ proxyFrameHtml, frameLoadState: "success" }),
        onFailure: (frameLoadError) =>
          this.setState({ frameLoadState: "error", frameLoadError }),
      }),
    );
  }
  private installDirectSelectionListener(): void {
    this.cleanupDirectSelectionListener?.();
    const iframe = this.iframeRef.current;
    if (!iframe || !this.proxyFrameSrcDoc) return;
    try {
      const frameDocument = iframe.contentDocument;
      const frameWindow = iframe.contentWindow;
      if (!frameDocument || !frameWindow) return;
      this.cleanupDirectSelectionListener = listenToFrameSelection({
        frameDocument,
        frameWindow,
        onSelection: (selection) => {
          this.selection = cloneHighlightAnimatorSelection(selection);
          removeLivePreviewOverlay(frameDocument);
        },
      });
    } catch {
      this.cleanupDirectSelectionListener = null;
    }
  }
  private requestFrameCapture(output: {
    width: number;
    height: number;
  }): Effect.Effect<HighlightAnimatorFrameCapture, unknown> {
    const iframe = this.iframeRef.current;
    const surface = this.surfaceRef.current;
    if (!iframe || !surface || !this.proxyFrameSrcDoc)
      return Effect.fail(new Error("Load a page before exporting."));
    const crop = getFrameCropRect({
      frame: this.state.frame,
      iframe,
      surface,
    });
    if (!isCropInsideIframe({ crop, iframe })) {
      return Effect.fail(
        new Error(
          "Keep the export frame inside the website page frame before exporting.",
        ),
      );
    }
    return captureFrameFromSameOriginIframe({
      iframe,
      crop,
      output,
      fallbackSelection: this.selection,
      proxy: this.currentInputs.proxy,
    }).pipe(
      Effect.flatMap((capture) =>
        capture
          ? Effect.succeed(capture)
          : Effect.fail(
              new Error(
                "The highlighted page must be loaded through the same-origin reader proxy before preview or export.",
              ),
            ),
      ),
    );
  }
  private renderLivePreview(
    durationMs: number,
    style = this.state.style,
    layerMode = this.state.markupLayerMode,
  ): boolean {
    const iframe = this.iframeRef.current;
    const surface = this.surfaceRef.current;
    if (
      !this.state.loadedUrl ||
      !iframe ||
      !surface ||
      !this.proxyFrameSrcDoc
    ) {
      this.setState({
        exportError: "Load a page before generating a preview.",
      });
      return false;
    }
    const crop = getFrameCropRect({
      frame: this.state.frame,
      iframe,
      surface,
    });
    if (!isCropInsideIframe({ crop, iframe })) {
      this.setState({
        exportError:
          "Keep the export frame inside the website page frame before generating a preview.",
      });
      return false;
    }
    const frameWindow = iframe.contentWindow;
    const frameDocument = iframe.contentDocument;
    if (frameDocument) removeLivePreviewOverlay(frameDocument);
    const currentSelection = frameWindow
      ? getDocumentSelection(frameWindow)
      : this.selection;
    if (currentSelection.text)
      this.selection = cloneHighlightAnimatorSelection(currentSelection);
    const selection =
      frameDocument && !currentSelection.text
        ? (recreateSelectionFromSynthetic(frameDocument, this.selection) ??
          cloneHighlightAnimatorSelection(this.selection))
        : cloneHighlightAnimatorSelection(this.selection);
    const previewResult = renderLivePreviewOverlay({
      iframe,
      crop,
      selection,
      color: this.state.color,
      textColor: this.state.textColor,
      style,
      layerMode,
      durationMs,
    });
    if (!previewResult.success) {
      this.setState({
        exportError:
          "Select text inside the export frame before generating a preview.",
      });
      this.isLivePreviewVisible = false;
      return false;
    }
    frameWindow?.getSelection()?.removeAllRanges();
    this.isLivePreviewVisible = true;
    return true;
  }
  private scheduleReactivePreview(): void {
    if (!this.isLivePreviewVisible) return;
    if (this.previewReplayTimer != null)
      window.clearTimeout(this.previewReplayTimer);
    this.previewReplayTimer = window.setTimeout(() => {
      this.previewReplayTimer = null;
      this.setState({
        exportError: null,
      });
      this.renderLivePreview(this.state.speedDurationMs);
    }, 0);
  }
}
