import type { RenderUnifiedSurface } from "@/features/core/ui/components/shared-composer/types";
import type { ExternalReferenceSearchRequest } from "@/features/editor/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";

interface AIChatModeChangeRequest {
  nextMode: "search";
  text: string;
  hasStructuredReferences: boolean;
}

export interface AgentChatViewProps {
  onClose?: () => void;
  isUnifiedSurface?: boolean;
  disableAutoScroll?: boolean;
  requireProviderConnection?: boolean;
  useExternalInnerColumn?: boolean;
  displayContext?: "overlay-select" | "sidebar" | "dashboard";
  onRequestModeChange?: (request: AIChatModeChangeRequest) => void;
  isUnifiedComposerActive?: boolean;
  isSurfaceActive?: boolean;
  renderUnifiedSurface?: RenderUnifiedSurface;
  externalHistorySidebarHost?: HTMLElement | null;
  externalHistorySidebarHoverOpenRequestKey?: number;
  externalHistorySidebarToggleRequestKey?: number;
  controlledHistorySidebarState?: {
    isOpen: boolean;
    mode: "locked" | "overlay";
    onPreviewOpen: () => void;
    onToggleOpen: () => void;
    /** Closes a sidebar that covers the chat. */
    onThreadSelected?: () => void;
    onMouseLeave?: () => void;
  };
  renderTopLevelComposerExternally?: boolean;
  onReferenceSearchStateChange?: (
    request: ExternalReferenceSearchRequest | null,
  ) => void;
  onMainContentScrolledChange?: (isScrolled: boolean) => void;
  readOnly?: boolean;
  agentSessionId?: string;
  sharedThreadEntities?: ContentEntity[] | null;
  onAgentSessionChange?: (sessionId: string | undefined) => void;
  showDashboardHistoryButton?: boolean;
  /**
   * The phone dashboard's floating top bar. History and New Chat go to the
   * leading host, Find and Share to the actions host, instead of the
   * surface's own top bar.
   */
  externalTopBarLeadingHost?: HTMLElement | null;
  externalTopBarActionsHost?: HTMLElement | null;
  renderHistorySidebarAsBottomSheet?: boolean;
  centerEmptyUnifiedComposer?: boolean;
  showEmptyUnifiedComposerTitle?: boolean;
  onAnonymousAuthRequest?: () => void;
}
