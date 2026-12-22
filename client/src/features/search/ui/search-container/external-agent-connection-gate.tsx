import { useOverlay } from "@/features/core/ui/components/overlay";
import { Dialog, DialogPopup } from "@/features/core/ui/coss/dialog";
import type { AgentPluginLaunchContext } from "@/features/external-agent-handoff/ui/agent-plugin-setup/logic";
import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import { MobileBottomSheetPortal } from "@/features/mobile-bottom-sheet/lazy";
import type { AgentPluginId } from "@/features/external-agent-handoff/types";

const AgentPluginSetup = lazySurface(
  async () =>
    (await import("@/features/external-agent-handoff/ui/agent-plugin-setup"))
      .AgentPluginSetup,
);
export const ExternalAgentConnectionGate = (props: {
  isMobilePhone: boolean;
  shadowRoot?: ShadowRoot | null;
  initialAgentPlugin?: AgentPluginId;
  initialAgentConnectionEstablished: boolean;
  onConnected: (
    agentPlugin: AgentPluginId,
    launchContext?: AgentPluginLaunchContext,
  ) => void;
  onClose: () => void;
}) => {
  const searchOverlay12 = useOverlay({
    kind: "dialog",
    deferClose: true,
    isOpen: !props.isMobilePhone,
    onClose: props.onClose,
    portalContainer: props.shadowRoot ?? undefined,
    documentSurface: props.shadowRoot ? "injected" : "owned",
  });
  if (props.isMobilePhone && typeof document !== "undefined") {
    return (
      <MobileBottomSheetPortal
        portalContainer={props.shadowRoot ?? document.body}
        documentSurface={props.shadowRoot ? "injected" : "owned"}
        ariaLabel="Connect an AI agent"
        contentVariant="content"
        bodyPadding="none"
        onClose={props.onClose}
      >
        <AgentPluginSetup
          source="dashboard-ask"
          initialTitle="Set up an MCP connector to use Ask"
          initialSubtitle="Connect Memex to your AI so it can answer from your library."
          initialAgentPlugin={props.initialAgentPlugin}
          initialAgentConnectionEstablished={
            props.initialAgentConnectionEstablished
          }
          useExternalAppSetupForGrok
          isMobile
          onConnected={props.onConnected}
          onClose={props.onClose}
        />
      </MobileBottomSheetPortal>
    );
  }
  return (
    <Dialog {...searchOverlay12.rootProps} {...searchOverlay12.modalProps}>
      <DialogPopup
        {...searchOverlay12.popupProps}
        {...searchOverlay12.focusProps}
        portalProps={searchOverlay12.portalProps}
        aria-label="Connect an AI agent"
        showCloseButton={false}
      >
        <AgentPluginSetup
          source="dashboard-ask"
          initialTitle="Set up an MCP connector to use Ask"
          initialSubtitle="Connect Memex to your AI so it can answer from your library."
          initialAgentPlugin={props.initialAgentPlugin}
          initialAgentConnectionEstablished={
            props.initialAgentConnectionEstablished
          }
          useExternalAppSetupForGrok
          onConnected={props.onConnected}
          onClose={props.onClose}
        />
      </DialogPopup>
    </Dialog>
  );
};
