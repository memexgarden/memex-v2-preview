import type { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type {
  ContentEntity,
  ContentEntityReference,
} from "@app/common/features/page-interactions/types";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import type { UserDoc, UserSettings } from "@app/common/features/users/types";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { ErrorHandlingBackgroundRemoteInterface } from "@/features/error-handling/logic/types";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import type { WebExtensionServiceInterface } from "@/features/web-extension-api/types";
import type { ClientBuildFlags } from "@/features/core/live/services/shared/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { SelectorWriteApp } from "@/features/core/utils/selector-write-order";
import type { HighlightElement } from "../utils/highlighter";
import type {
  AnnotationBrowserServiceInterface,
  AnnotationHighlightingServiceInterface,
  AnnotationsServiceInterface,
} from "../services/types";

export interface HighlightAnchoringGlobalState {
  currentContentEntity?: ContentEntity["id"];
  contentEntities: Record<string, ContentEntity>;
  referencesByContentEntityId: Record<
    string,
    { contentEntityIds: ContentEntityReference[] }
  >;
  publicUserProfilesById: Record<string, PublicUserProfile>;
  user: UserDoc | null;
  settings: { settings?: UserSettings };
}

type HighlightAnchoringPageInteractions = Pick<
  PageInteractionsBackgroundRemoteInterface,
  "updateSelector" | "openPageAndScrollToSelector" | "getContentEntities"
>;

type HighlightAnchoringRenderableSelector = Parameters<
  AnnotationHighlightingServiceInterface["renderHighlights"]
>[0][number];

type WithoutHoverContext<Selector> = Selector extends unknown
  ? Omit<Selector, "hoverContext">
  : never;

type HighlightAnchoringAnnotations = Omit<
  AnnotationsServiceInterface,
  "findHighlightsByContentId" | "renderHighlights"
> & {
  findHighlightsByContentId(
    selectorId: string,
    searchRoot?: ParentNode,
  ): HighlightElement[];
  renderHighlights(
    selectors: Array<WithoutHoverContext<HighlightAnchoringRenderableSelector>>,
  ): Effect.Effect<Map<string, HighlightElement[]>, unknown>;
};

type HighlightAnchoringIncomingEvent = Extract<
  ExtUIEvent,
  {
    type:
      | "highlightColorSettingChange"
      | "rerenderHighlights"
      | "annotationVisibilityModeChanged"
      | "scrollToHighlight"
      | "removeHighlight"
      | "clearRenderedHighlights";
  }
>;

type HighlightAnchoringOutgoingEvent = Extract<
  ExtUIEvent,
  | { type: "highlightClicked" }
  | { type: "drawingSelectorDragStarted" }
  | { type: "showError" }
>;

export interface HighlightAnchoringGlobalLogicPluginDependencies {
  services: { logger: LoggerServiceInterface };
  getGlobalState(): Readonly<HighlightAnchoringGlobalState>;
  annotations: HighlightAnchoringAnnotations;
  browser: AnnotationBrowserServiceInterface;
  pageInteractions: HighlightAnchoringPageInteractions;
  /** The app that orders the writes of a selector. */
  writeApp: SelectorWriteApp;
  webExtension: Pick<
    WebExtensionServiceInterface,
    "isCommandBridgeReady" | "sendCommandBridgeMessage"
  >;
  errorHandling: Pick<ErrorHandlingBackgroundRemoteInterface, "events">;
  runtimeConfig: ImageUrlRuntimeConfig;
  buildFlags: ClientBuildFlags;
  events: {
    listen(
      listener: (event: HighlightAnchoringIncomingEvent) => void,
    ): () => void;
    emitDetached(event: HighlightAnchoringOutgoingEvent): void;
  };
  updateContentEntity(entity: ContentEntity): void;
  isExtensionContextInvalid(): boolean;
  /** An open reader document gets each jump too, and answers it. */
  hasReaderDocument(): boolean;
}
