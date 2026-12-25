import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { MobileBrowserServiceInterface } from "@/features/mobile-browser/types";
import type {
  OpenSearchResult,
  OpenSearchResultContext,
} from "@/features/search/ui/search-container/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { MemexContentEntityResolver } from "@/features/core/utils/content-entity-resolver";
import type { ReferencePopoutEvents } from "../utils/reference-popout-events";
import type { ReferenceMouseEvent } from "./contexts";
import {
  emitScrollToReference,
  getAnnotationScrollTargetId,
  type ReferenceNavigation,
} from "./reference-navigation";

const REFERENCE_POPOUT_CLOSE_DELAY_MS = 500;

interface AnnotationScrollTargetParams {
  contentEntityResolver: MemexContentEntityResolver;
  annotationContent: unknown;
  selectorId: string | null | undefined;
  contentId: string | null | undefined;
  navigation: ReferenceNavigation;
  runtimeConfig: ImageUrlRuntimeConfig;
}

export interface ReferencePopoutDeps {
  referencePopoutEvents: ReferencePopoutEvents;
  mobileBrowser: MobileBrowserServiceInterface;
}

export class ReferencePopoutPlugin extends LogicPlugin<
  ReferencePopoutDeps,
  {
    showPopout: boolean;
    isPopoutPinned: boolean;
    iconElement: HTMLElement | null;
  }
> {
  private readonly popoutId = `memex-reference-popout-${Date.now()}-${Math.random()}`;
  private closeTimeout: number | null = null;

  constructor(deps: ReferencePopoutDeps) {
    super({
      deps,
      initialState: {
        showPopout: false,
        isPopoutPinned: false,
        iconElement: null,
      },
    });
  }

  setIconElement = (iconElement: HTMLElement | null) =>
    this.setState({ iconElement });

  protected async onInitialize(): Promise<void> {
    this.registerCleanup(
      this.deps.referencePopoutEvents.listen((event) => {
        if (event?.popoutId && event.popoutId !== this.popoutId) {
          this.closePopout();
        }
      }),
    );
  }

  protected async onCleanup(): Promise<void> {
    this.clearScheduledClose();
  }

  openPopout = () => {
    this.deps.referencePopoutEvents.emit({ popoutId: this.popoutId });
    this.setState({ showPopout: true });
  };
  setPopoutPinned = (isPopoutPinned: boolean) =>
    this.setState({ isPopoutPinned });
  closePopout = () =>
    this.setState({ showPopout: false, isPopoutPinned: false });

  clearScheduledClose = (): void => {
    if (this.closeTimeout == null) {
      return;
    }
    window.clearTimeout(this.closeTimeout);
    this.closeTimeout = null;
  };

  scheduleClose = (): void => {
    this.clearScheduledClose();
    this.closeTimeout = window.setTimeout(() => {
      this.closeTimeout = null;
      this.closePopout();
    }, REFERENCE_POPOUT_CLOSE_DELAY_MS);
  };

  openChatMessageOrTogglePopout = (
    event: ReferenceMouseEvent,
    params: {
      isChatMessage: boolean;
      contentId: string | null | undefined;
      chatMessageId: string | null;
      events: ExtUIContextType["events"];
    },
  ): void => {
    event.stopPropagation();
    if (params.isChatMessage && params.contentId) {
      const messageId = Number(params.chatMessageId);
      params.events.emitDetached({
        type: "dashboardRouteRequested",
        route: "agent-chat",
        agentSessionId: params.contentId,
        ...(Number.isFinite(messageId)
          ? {
              messageId,
            }
          : {}),
      });
      return;
    }
    if (this.state.showPopout) {
      this.closePopout();
    } else {
      this.openPopout();
    }
  };

  openAnnotationReference = (
    event: ReferenceMouseEvent,
    params: AnnotationScrollTargetParams,
  ): void => {
    event.stopPropagation();
    this.scrollToAnnotationTarget(params);
    this.openPopout();
  };

  scrollToAnnotationTarget = (params: AnnotationScrollTargetParams): void => {
    const targetId = getAnnotationScrollTargetId({
      contentEntities: params.contentEntityResolver.getContentEntitiesById(),
      annotationContent: params.annotationContent,
      selectorId: params.selectorId,
      contentId: params.contentId,
    });
    if (!targetId) return;
    emitScrollToReference({
      globalLogic: params.navigation,
      runtimeConfig: params.runtimeConfig,
      contentId: targetId,
    });
  };

  /** Opens the previewed content the way a click on its search result does. */
  openPreviewContent = (params: {
    event?: { stopPropagation: () => void };
    contentId: string | null | undefined;
    navigation: ReferenceNavigation;
    runtimeConfig: ImageUrlRuntimeConfig;
    openSearchResult: OpenSearchResult;
    surface: Pick<
      OpenSearchResultContext,
      "displayContext" | "dashboardViewType" | "isSharedPage"
    >;
  }): void => {
    params.event?.stopPropagation();
    const entity = params.contentId
      ? params.navigation.state.contentEntities[params.contentId]
      : undefined;
    if (!entity) return;
    this.closePopout();
    params.openSearchResult(entity as ContentEntity, {
      ...params.surface,
      mobileBrowser: this.deps.mobileBrowser,
      globalLogic: params.navigation,
      runtimeConfig: params.runtimeConfig,
    });
  };
}
