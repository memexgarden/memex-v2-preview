import { Effect } from "effect";
import { ConfirmationDialogPlugin } from "@/features/core/ui/components/confirmation-dialog";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { BrowserFileServiceInterface } from "@/features/ui-environment/services/types";
import type { PluginRegistry } from "@embedpdf/react-pdf-viewer";
import {
  type ViewerAnnotationIntegration,
  unregisterViewerAnnotationIntegration,
} from "@/features/core/utils/viewer-annotation-integration";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { PdfContentEntity } from "@app/common/features/page-interactions/types";
import type { PdfToolbarControls, ViewerResolvedDocument } from "../types";
import type { ReaderDocumentPagePart } from "@/features/in-page-ui/ui/phone-shell/types";
import type { PdfViewerDocument } from "../utils/pdf-resolve";

interface PdfDocumentRendererLogicDependencies {
  context: OptionsContextType;
  resolvedDocument: ViewerResolvedDocument<PdfContentEntity, PdfViewerDocument>;
  document: PdfViewerDocument;
  browserFile: BrowserFileServiceInterface;
  onPdfToolbarControlsChanged:
    ((controls: PdfToolbarControls | null) => void) | undefined;
  onDocumentRendered: (() => void) | undefined;
  onPdfAnnotationStyleMenuRequested: (() => void) | undefined;
  pdfZoomPercent: number | undefined;
  pdfAnnotationEditorMode: "none" | "ink" | "stamp" | undefined;
  pdfConfirmTextMarkupAnnotations: boolean | undefined;
  pdfAnnotationColorId?: number;
  pdfAnnotationColor?: string;
  pdfNavigationLocked?: boolean;
  pdfPageControlsBottomInset?: string;
  pdfViewportTopInset?: string;
  onPdfDialogOpenChange?: (isOpen: boolean) => void;
}

interface PdfDocumentRendererLogicState {
  pdfObjectUrl: string | null;
  loadDocumentState: TaskState;
  loadDocumentError: string | null;
}

type Ref<T> = { current: T };

function createRef<T>(current: T): Ref<T> {
  return { current };
}

export type PdfViewerEvent = Parameters<
  Parameters<NonNullable<OptionsContextType["events"]["listen"]>>[0]
>[0];

/**
 * The renderer's EmbedPDF actions for keyboard input and viewer events. The
 * renderer module connects them to the EmbedPDF operations in utils/.
 */
export type PdfRendererViewerActions = {
  handleReady(logic: PdfDocumentRendererLogic, registry: PluginRegistry): void;
  handleKeyDown(logic: PdfDocumentRendererLogic, event: KeyboardEvent): void;
  handleViewerEvent(
    logic: PdfDocumentRendererLogic,
    event: PdfViewerEvent,
  ): void;
};

type PdfDocumentRendererLogicDeps = {
  viewerActions: PdfRendererViewerActions;
  initialInputs: PdfDocumentRendererLogicDependencies;
};

/** Owns post-render PDF integration workflows and their cleanups. */
export class PdfDocumentRendererLogic extends Logic<
  PdfDocumentRendererLogicDeps,
  PdfDocumentRendererLogicState,
  never,
  { confirmation: ConfirmationDialogPlugin }
> {
  private stopViewerEvents: (() => void) | null = null;
  private loadRequest = new LatestRequest(this.signal);
  private readonly scrollRequest = new LatestRequest(() => this.signal);
  private ready = false;
  private renderedTimeout: number | null = null;
  private objectUrl: {
    url: string;
    browserFile: BrowserFileServiceInterface;
  } | null = null;
  readonly containerRef = createRef<HTMLDivElement | null>(null);
  readonly registryRef = createRef<PluginRegistry | null>(null);
  pdfNavigationLockedRef = createRef(
    this.currentInputs.pdfNavigationLocked === true,
  );
  embedPdfTextSelectionCleanupRef = createRef<(() => void) | null>(null);
  embedPdfDocumentCleanupRef = createRef<(() => void) | null>(null);
  embedPdfAnnotationIntegrationRef =
    createRef<ViewerAnnotationIntegration | null>(null);
  private detachPagePart: (() => void) | null = null;
  annotationLoadedDocumentIdsRef = createRef(new Set<string>());
  nativeAnnotationSaveIdsRef = createRef(new Set<string>());
  // These transient maps are consumed by the EmbedPDF integration, whose
  // feature-local record types are in utils/pdf-renderer-types.ts.
  // oxlint-disable-next-line typescript/no-explicit-any
  nativeAnnotationSavePromisesRef = createRef(new Map<string, any>());
  // oxlint-disable-next-line typescript/no-explicit-any
  pendingAnnotationAppearancePatchesRef = createRef(new Map<string, any>());
  previousPdfSelectionKeyRef = createRef<string | null>(null);
  // oxlint-disable-next-line typescript/no-explicit-any
  activePdfTextSelectionRef = createRef<any>(null);
  // oxlint-disable-next-line typescript/no-explicit-any
  latestPdfTextSelectionRef = createRef<any>(null);
  // oxlint-disable-next-line typescript/no-explicit-any
  pendingPdfImageSelectionsRef = createRef(new Map<string, any>());
  // oxlint-disable-next-line typescript/no-explicit-any
  pendingEmbedPdfTextMarkupRecolorsRef = createRef(new Map<string, any>());
  pendingEmbedPdfSelectorDeletesRef = createRef(new Set<string>());
  // oxlint-disable-next-line typescript/no-explicit-any
  pendingNativePdfTextSelectionActionRef = createRef<any>(null);
  focusedPdfSelectorIdsRef = createRef(new Set<string>());
  shiftKeyDownRef = createRef(false);
  pdfAnnotationColorIdRef = createRef(this.currentInputs.pdfAnnotationColorId);
  pdfAnnotationColorRef = createRef(this.currentInputs.pdfAnnotationColor);

  disposeEmbedPdfIntegrationResources(): void {
    this.scrollRequest.cancel();
    this.embedPdfTextSelectionCleanupRef.current?.();
    this.embedPdfTextSelectionCleanupRef.current = null;
    this.embedPdfDocumentCleanupRef.current?.();
    this.embedPdfDocumentCleanupRef.current = null;
    if (this.embedPdfAnnotationIntegrationRef.current) {
      unregisterViewerAnnotationIntegration(
        this.embedPdfAnnotationIntegrationRef.current,
      );
      this.embedPdfAnnotationIntegrationRef.current = null;
    }
    this.detachPagePart?.();
    this.detachPagePart = null;
    this.annotationLoadedDocumentIdsRef.current.clear();
    this.nativeAnnotationSaveIdsRef.current.clear();
    this.nativeAnnotationSavePromisesRef.current.clear();
    this.pendingAnnotationAppearancePatchesRef.current.clear();
    this.pendingPdfImageSelectionsRef.current.clear();
    this.pendingEmbedPdfTextMarkupRecolorsRef.current.clear();
  }

  /** The signal aborts when the reader opens another highlight or the document closes. */
  startScrollRequest(): AbortSignal {
    return this.scrollRequest.start();
  }

  setShiftKeyDown(shiftKeyDown: boolean): void {
    this.shiftKeyDownRef.current = shiftKeyDown;
  }

  private replaceRegistry(registry: PluginRegistry | null): void {
    if (this.renderedTimeout !== null) {
      window.clearTimeout(this.renderedTimeout);
      this.renderedTimeout = null;
    }
    this.registryRef.current = registry;
  }

  setEmbedPdfAnnotationIntegration(
    integration: ViewerAnnotationIntegration | null,
  ): void {
    this.embedPdfAnnotationIntegrationRef.current = integration;
  }

  setEmbedPdfDocumentPagePart(pagePart: ReaderDocumentPagePart): void {
    this.detachPagePart?.();
    this.detachPagePart =
      this.currentInputs.context.globalLogic.registerReaderDocumentPagePart(
        () => this.currentInputs.resolvedDocument.entity.id,
        pagePart,
      );
  }

  setEmbedPdfTextSelectionCleanup(cleanup: (() => void) | null): void {
    this.embedPdfTextSelectionCleanupRef.current = cleanup;
  }

  setEmbedPdfDocumentCleanup(cleanup: (() => void) | null): void {
    this.embedPdfDocumentCleanupRef.current = cleanup;
  }

  setLatestPdfTextSelection(
    selection: PdfDocumentRendererLogic["latestPdfTextSelectionRef"]["current"],
  ): void {
    this.latestPdfTextSelectionRef.current = selection;
  }

  setPreviousPdfSelectionKey(selectionKey: string | null): void {
    this.previousPdfSelectionKeyRef.current = selectionKey;
  }

  setFocusedPdfSelectorIds(selectorIds: Set<string>): void {
    this.focusedPdfSelectorIdsRef.current = selectorIds;
  }

  clearPendingNativePdfTextSelectionAction(): void {
    this.pendingNativePdfTextSelectionActionRef.current = null;
  }

  /** The renderer's current inputs, for the renderer module's actions. */
  get inputs(): PdfDocumentRendererLogicDependencies {
    return this.currentInputs;
  }

  constructor(deps: PdfDocumentRendererLogicDeps) {
    super({
      deps,
      initialState: {
        pdfObjectUrl: null,
        loadDocumentState: "pristine",
        loadDocumentError: null,
      },
      plugins: { confirmation: () => new ConfirmationDialogPlugin({}) },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.loadRequest.cancel();
    this.loadRequest = new LatestRequest(this.signal);
    this.signal.addEventListener(
      "abort",
      () => {
        this.loadRequest.cancel();
        this.revokeObjectUrl();
      },
      { once: true },
    );
    this.ready = true;
    this.trackShiftKey();
    this.listenForKeyboardActions();
    this.listenForViewerEvents();
    void this.loadDocument();
  }

  /** Tracks Shift so the Note action can route a reference to the last active editor. */
  private trackShiftKey(): void {
    const resetShiftKeyDown = () => {
      this.setShiftKeyDown(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Shift") {
        this.setShiftKeyDown(true);
      }
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Shift") {
        resetShiftKeyDown();
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        resetShiftKeyDown();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", resetShiftKeyDown);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    this.registerCleanup(() => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", resetShiftKeyDown);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    });
  }

  /** Escape and Backspace act on the PDF's pending and selected annotations. */
  private listenForKeyboardActions(): void {
    const handleKeyDown = (event: KeyboardEvent) => {
      this.deps.viewerActions.handleKeyDown(this, event);
    };
    window.addEventListener("keydown", handleKeyDown, true);
    this.registerCleanup(() => {
      window.removeEventListener("keydown", handleKeyDown, true);
    });
  }

  handleEmbedPdfReady(registry: PluginRegistry, url: string | null): void {
    if (this.signal.aborted || !url || this.objectUrl?.url !== url) {
      return;
    }
    this.replaceRegistry(registry);
    this.deps.viewerActions.handleReady(this, registry);
  }

  private listenForViewerEvents(): void {
    this.stopViewerEvents?.();
    this.stopViewerEvents = this.listen(
      this.currentInputs.context.events,
      (event) => {
        this.deps.viewerActions.handleViewerEvent(this, event);
      },
    );
  }

  protected onInputsChange(
    previous: PdfDocumentRendererLogicDependencies,
  ): void {
    this.pdfAnnotationColorIdRef.current =
      this.currentInputs.pdfAnnotationColorId;
    this.pdfAnnotationColorRef.current = this.currentInputs.pdfAnnotationColor;
    this.pdfNavigationLockedRef.current =
      this.currentInputs.pdfNavigationLocked === true;
    if (
      this.ready &&
      previous.context.events !== this.currentInputs.context.events
    ) {
      this.listenForViewerEvents();
    }
    if (
      this.ready &&
      (previous.document !== this.currentInputs.document ||
        previous.browserFile !== this.currentInputs.browserFile)
    ) {
      void this.loadDocument();
    }
  }

  protected async onCleanup(): Promise<void> {
    this.loadRequest.cancel();
    this.revokeObjectUrl();
    this.disposeEmbedPdfIntegrationResources();
    this.currentInputs.onPdfToolbarControlsChanged?.(null);
    this.currentInputs.onPdfDialogOpenChange?.(false);
  }

  private async loadDocument(): Promise<void> {
    const signal = this.loadRequest.start();
    this.revokeObjectUrl();
    this.setState({ loadDocumentState: "running", loadDocumentError: null });
    await runTask({
      name: "loadDocument",
      signal,
      deps: { services: this.currentInputs.context.services },
      task: () => this.loadDocumentEffect(signal),
    });
  }

  private loadDocumentEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    const { document, browserFile, context, onDocumentRendered } =
      this.currentInputs;
    return Effect.gen({ self: this }, function* () {
      const bytes = yield* Effect.tryPromise({
        try: () => document.getBytes(),
        catch: (error) => error,
      });
      if (signal.aborted) {
        return;
      }

      const pdfBytes = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(pdfBytes).set(bytes);
      const url = yield* Effect.try({
        try: () => {
          const url = browserFile.createObjectUrl(
            new Blob([pdfBytes], { type: "application/pdf" }),
          );
          // Cleanup and the next load revoke the URL that is held here.
          this.objectUrl = { browserFile, url };
          return url;
        },
        catch: (error) => error,
      });
      if (signal.aborted) {
        return;
      }
      this.setState({
        pdfObjectUrl: url,
        loadDocumentState: "success",
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) {
            return;
          }
          context.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "pdf-viewer:load-document",
              errorClass: "red",
            },
          });
          this.setState({
            loadDocumentState: "error",
            loadDocumentError:
              error instanceof Error ? error.message : String(error),
          });
          onDocumentRendered?.();
        }),
      ),
    );
  }

  scheduleDocumentRendered(
    registry: PluginRegistry,
    callback?: () => void,
  ): void {
    if (
      this.signal.aborted ||
      registry !== this.registryRef.current ||
      !callback
    ) {
      return;
    }
    this.renderedTimeout = window.setTimeout(() => {
      if (!this.signal.aborted && registry === this.registryRef.current) {
        this.renderedTimeout = null;
        callback();
      }
    }, 0);
  }

  private revokeObjectUrl(): void {
    this.replaceRegistry(null);
    if (!this.objectUrl) {
      return;
    }
    this.objectUrl.browserFile.revokeObjectUrl(this.objectUrl.url);
    this.objectUrl = null;
    this.setState({ pdfObjectUrl: null });
  }
}
