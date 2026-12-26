import type { TaskState } from "@app/common/features/core/logic/logic";
import type {
  HighlightExportMediaServiceInterface,
  HighlightProxyServiceInterface,
} from "../services/types";
import type {
  HighlightAnimatorExportFormat,
  HighlightAnimatorStyle,
} from "./export";

export type FrameRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type PageFrameSize = {
  width: number;
  height: number;
};

export type DragMode = "move" | "resize";

export type AnimationStyleConfig = {
  id: HighlightAnimatorStyle;
  label: string;
};

export type MarkupLayerMode = "behind-text" | "in-front";

export type MarkupLayerModeConfig = {
  id: MarkupLayerMode;
  label: string;
};

export type ExportOption = {
  id: HighlightAnimatorExportFormat;
  label: string;
  isSupported: boolean;
};

type VideoSupport = Record<"webm" | "mp4", boolean>;

export interface HighlightAnimatorLogicDependencies {
  proxy: HighlightProxyServiceInterface;
  exportMedia: HighlightExportMediaServiceInterface;
  publicOrigin: string;
}

export interface HighlightAnimatorLogicState {
  urlInput: string;
  loadedUrl: string | null;
  urlError: string | null;
  frame: FrameRect;
  pageFrameSize: PageFrameSize;
  color: string;
  colorHexInput: string;
  textColor: string;
  textColorHexInput: string;
  isColorPickerOpen: boolean;
  isTextColorPickerOpen: boolean;
  style: HighlightAnimatorStyle;
  markupLayerMode: MarkupLayerMode;
  speedDurationMs: number;
  isFrameLoaded: boolean;
  frameLoadState: TaskState;
  frameLoadError: string | null;
  proxyFrameHtml: string | null;
  exportFormat: HighlightAnimatorExportFormat | null;
  exportState: TaskState;
  loadVideoSupportState: TaskState;
  loadVideoSupportError: string | null;
  exportError: string | null;
  videoSupport: VideoSupport;
}
