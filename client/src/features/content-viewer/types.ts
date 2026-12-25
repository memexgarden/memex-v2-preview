import type { Effect } from "effect";
import type { ExtGlobalUIState } from "@/features/global-ui-state/types";
import type {
  ComponentType,
  ReactNode,
} from "@/features/core/logic/react-types";
import type { PdfAnnotationObject } from "@embedpdf/models";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import type { PageBridgeRuntime } from "@/features/mobile-sidebar-page/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { ContentViewerFilesStorageInterface } from "./utils/file-cache-key";

interface ViewerAdapterCapabilities {
  textHighlights: boolean;
  areaHighlights: boolean;
}

export interface ViewerResolvedDocument<
  TEntity extends ContentEntity = ContentEntity,
  TDocument = unknown,
> {
  entity: TEntity;
  sourceUrl: string;
  document: TDocument;
}

export interface ViewerFileRequest {
  accept: string;
  buttonLabel: string;
  message: string;
}

export type ViewerYoutubeToolMode = "transcript" | "summary" | "notes";

export type ViewerDocumentResolution<
  TEntity extends ContentEntity = ContentEntity,
  TDocument = unknown,
> =
  | {
      status: "resolved";
      resolvedDocument: ViewerResolvedDocument<TEntity, TDocument>;
    }
  | {
      status: "requires-user-file";
      fileRequest: ViewerFileRequest;
    };

export interface ViewerBackendSelectionContext {
  contentId?: string | null;
  demoId?: string | null;
  url?: string | null;
  contentType?: string | null;
  detectedContentType?: string | null;
  contentEntity?: ContentEntity | null;
  runtimeConfig: ImageUrlRuntimeConfig;
  bgModules: {
    pageInteractions: Pick<
      PageInteractionsBackgroundRemoteInterface,
      "getContentEntities"
    >;
  };
  publicToken?: string;
}

export type ViewerBackendResolveParams<
  TPageInteractions extends object = PageInteractionsBackgroundRemoteInterface,
  TServices extends object | undefined = undefined,
> = {
  contentId?: string | null;
  url?: string | null;
  contentEntity?: ContentEntity | null;
  demoId?: string | null;
  localFile?: File | null;
  publicToken?: string;
  sharedResourceId?: string;
  userId?: string | null;
  runtimeConfig: ImageUrlRuntimeConfig;
  bgModules: {
    pageInteractions: TPageInteractions;
  };
  storage?: {
    contentViewerFiles: ContentViewerFilesStorageInterface;
  };
} & (TServices extends object ? { services: TServices } : {});

export interface ViewerBackendRenderProps<
  TEntity extends ContentEntity = ContentEntity,
  TDocument = unknown,
> {
  context: OptionsContextType;
  /** The bridge to the content frame of the web viewer. */
  pageBridgeRuntime: PageBridgeRuntime;
  resolvedDocument: ViewerResolvedDocument<TEntity, TDocument>;
  mobileYoutubeReader?: boolean;
  onDocumentRendered?: () => void;
  onPdfToolbarControlsChanged?: (controls: PdfToolbarControls | null) => void;
  pdfDesktopToolbar?: ReactNode;
  pdfZoomPercent?: number;
  pdfAnnotationEditorMode?: "none" | "ink" | "stamp";
  pdfAnnotationColorId?: number;
  pdfAnnotationColor?: string;
  pdfConfirmTextMarkupAnnotations?: boolean;
  pdfNavigationLocked?: boolean;
  /** CSS length that lifts EmbedPDF's page counter above a bar over the document's bottom edge. */
  pdfPageControlsBottomInset?: string;
  /** CSS length the PDF viewer starts below, so a bar over the top edge never covers the document. */
  pdfViewportTopInset?: string;
  /** Called when one of EmbedPDF's own dialogs (print, security, …) opens or closes. */
  onPdfDialogOpenChange?: (isOpen: boolean) => void;
  toolMode?: ViewerYoutubeToolMode;
  onPdfAnnotationStyleMenuRequested?: () => void;
}

export type PdfToolbarTool = {
  id: string;
  label: string;
  disabled: boolean;
  active: boolean;
};

type PdfToolbarZoomPreset = {
  name: string;
  value: string | number;
};

type PdfToolbarSearchState = {
  query: string;
  total: number;
  activeResultIndex: number;
  loading: boolean;
  active: boolean;
  showAllResults: boolean;
  matchCase: boolean;
  wholeWord: boolean;
  consecutive: boolean;
};

type PdfToolbarPageSettingsState = {
  spreadMode: "none" | "odd" | "even";
  scrollStrategy: "vertical" | "horizontal";
};

type PdfToolbarHistoryState = {
  canUndo: boolean;
  canRedo: boolean;
};

export type PdfTextMarkupStyle =
  "highlight" | "underline" | "strikeout" | "squiggly";

export interface PdfToolbarControls {
  documentId: string;
  annotationTools: PdfToolbarTool[];
  shapeTools: PdfToolbarTool[];
  selectedTextMarkupStyle: PdfTextMarkupStyle | null;
  zoomPercent: number;
  zoomPresets: PdfToolbarZoomPreset[];
  search: PdfToolbarSearchState;
  pageSettings: PdfToolbarPageSettingsState;
  history: PdfToolbarHistoryState;
  setAnnotationTool(toolId: string | null): void;
  setSelectedTextMarkupStyle(style: PdfTextMarkupStyle): boolean;
  requestZoom(value: string | number): void;
  zoomIn(): void;
  zoomOut(): void;
  undo(): void;
  redo(): void;
  searchDocument(query: string): void;
  nextSearchResult(): void;
  previousSearchResult(): void;
  setSearchShowAllResults(showAllResults: boolean): void;
  setSearchFlags(flags: {
    matchCase: boolean;
    wholeWord: boolean;
    consecutive: boolean;
  }): void;
  setSpreadMode(mode: "none" | "odd" | "even"): void;
  setScrollStrategy(strategy: "vertical" | "horizontal"): void;
  setAnnotationColor(color: string): void;
  toggleChapters(): void;
  toggleSearchPanel(): void;
  openFileDialog(): boolean;
  closeDocument(): boolean;
  openPrintDialog(): boolean;
  openSecurityDialog(): boolean;
  toggleScreenshotCapture(): boolean;
  toggleFullscreen(): boolean;
  getAnnotations(): PdfAnnotationObject[];
}

export interface ViewerBackend<
  TEntity extends ContentEntity = ContentEntity,
  TDocument = unknown,
  TPageInteractions extends object = PageInteractionsBackgroundRemoteInterface,
  TServices extends object | undefined = undefined,
> {
  key: string;
  supportedContentTypes: readonly string[];
  capabilities: ViewerAdapterCapabilities;
  isFallback?: boolean;
  matches(params: ViewerBackendSelectionContext): boolean;
  resolveDocument(
    params: ViewerBackendResolveParams<TPageInteractions, TServices>,
  ): Effect.Effect<ViewerDocumentResolution<TEntity, TDocument>, unknown>;
  DocumentRenderer: ComponentType<ViewerBackendRenderProps<TEntity, TDocument>>;
}

type ViewerBridgePluginKey =
  | "settings"
  | "tags"
  | "views"
  | "autoTagging"
  | "highlightAnchoring"
  | "onboarding";
export type ViewerBridgePluginStates = {
  [Key in ViewerBridgePluginKey]?: Partial<
    OptionsContextType["globalLogic"]["plugins"][Key]["state"]
  >;
};

export type ViewerContentBridgeStateUpdate = Partial<ExtGlobalUIState> & {
  pluginStates?: ViewerBridgePluginStates;
} & Record<string, unknown>;

/** The module and message names of the bridge between the web viewer and its content frame. */
export const VIEWER_CONTENT_BRIDGE_SYNC_MODULE = "viewer-content-bridge-sync";
export const VIEWER_CONTENT_BRIDGE_FRAME_STATE_UPDATE_EVENT =
  "frameStateUpdate";
export const VIEWER_CONTENT_BRIDGE_PARENT_STATE_UPDATE_EVENT =
  "parentStateUpdate";
export const VIEWER_CONTENT_BRIDGE_APPLY_PARENT_STATE_METHOD =
  "applyParentStateUpdate";
/** Parent -> frame: the bottom safe area of the reader page in pixels. */
export const VIEWER_CONTENT_BRIDGE_BOTTOM_SAFE_AREA_EVENT = "bottomSafeArea";
