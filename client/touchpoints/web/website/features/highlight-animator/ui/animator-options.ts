import { getInitialUrl } from "./animator-utils";
import type {
  AnimationStyleConfig,
  ExportOption,
  FrameRect,
  HighlightAnimatorLogicState,
  MarkupLayerModeConfig,
  PageFrameSize,
} from "./animator-types";

const DEFAULT_FRAME: FrameRect = {
  x: 15,
  y: 14,
  width: 64,
  height: 52,
};

export const DEFAULT_PAGE_FRAME_SIZE: PageFrameSize = {
  width: 100,
  height: 100,
};

const DEFAULT_COLOR = "#f7d84a";

const DEFAULT_TEXT_COLOR = "#111827";

export const DEFAULT_SPEED_DURATION_MS = 2500;

export const ANIMATION_STYLES: AnimationStyleConfig[] = [
  {
    id: "chalk-underline",
    label: "Chalk underline",
  },
  {
    id: "cursor-select",
    label: "Cursor select",
  },
  {
    id: "text-marker",
    label: "Text marker",
  },
  {
    id: "wiggly-marker",
    label: "Wiggly marker",
  },
];

export const MARKUP_LAYER_MODES: MarkupLayerModeConfig[] = [
  {
    id: "behind-text",
    label: "Behind text",
  },
  {
    id: "in-front",
    label: "In front",
  },
];

export function getInitialAnimatorState(): HighlightAnimatorLogicState {
  return {
    urlInput: getInitialUrl(),
    loadedUrl: null,
    urlError: null,
    frame: DEFAULT_FRAME,
    pageFrameSize: DEFAULT_PAGE_FRAME_SIZE,
    color: DEFAULT_COLOR,
    colorHexInput: DEFAULT_COLOR,
    textColor: DEFAULT_TEXT_COLOR,
    textColorHexInput: DEFAULT_TEXT_COLOR,
    isColorPickerOpen: false,
    isTextColorPickerOpen: false,
    style: "chalk-underline",
    markupLayerMode: "behind-text",
    speedDurationMs: DEFAULT_SPEED_DURATION_MS,
    isFrameLoaded: false,
    frameLoadState: "pristine",
    frameLoadError: null,
    proxyFrameHtml: null,
    exportFormat: null,
    exportState: "pristine",
    loadVideoSupportState: "pristine",
    loadVideoSupportError: null,
    exportError: null,
    videoSupport: {
      webm: true,
      mp4: true,
    },
  };
}

export function getExportOptions(
  videoSupport: HighlightAnimatorLogicState["videoSupport"],
): ExportOption[] {
  return [
    {
      id: "png",
      label: "PNG",
      isSupported: true,
    },
    {
      id: "webp",
      label: "WebP",
      isSupported: true,
    },
    {
      id: "gif",
      label: "GIF",
      isSupported: true,
    },
    {
      id: "webm",
      label: "WebM",
      isSupported: videoSupport.webm,
    },
    {
      id: "mp4",
      label: "MP4",
      isSupported: videoSupport.mp4,
    },
  ];
}
