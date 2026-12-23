import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import type { useOverlay } from "@/features/core/ui/components/overlay";
import { useUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import type { AIChatLogic } from "./ai-chat-logic";
import type { AIChatState } from "./ai-chat-logic-types";
import type { AgentChatViewModel } from "./agent-chat-view-model";

/** The popover that creates and copies the link of a shared thread. */
export const AgentChatShareDropdown = ({
  overlay,
  state,
  logic,
  canShareThread,
  currentSharedThreadLink,
}: {
  overlay: ReturnType<typeof useOverlay>;
  state: Readonly<AIChatState>;
  logic: AIChatLogic;
  canShareThread: boolean;
  currentSharedThreadLink: AgentChatViewModel["currentSharedThreadLink"];
}) => {
  const { ChatThreadShareDropdownContent } = useUICapabilities().sharing;
  return (
    <Popover {...overlay.rootProps} modal={false}>
      <PopoverPopup
        anchor={state.shareAnchorElement ?? null}
        {...overlay.positionProps}
        portalProps={overlay.portalProps}
        {...overlay.popupProps}
        {...overlay.focusProps}
        className="w-80 overflow-hidden"
      >
        <ChatThreadShareDropdownContent
          canCreateLink={canShareThread}
          shareUrl={state.shareUrl}
          creationState={
            state.shareCreationState === "pristine"
              ? "idle"
              : state.shareCreationState
          }
          errorMessage={state.shareCreationError}
          existingLink={currentSharedThreadLink}
          existingLinksLoadState={
            state.sharedThreadLinksLoadState === "pristine"
              ? "running"
              : state.sharedThreadLinksLoadState
          }
          existingLinksError={state.sharedThreadLinksLoadError}
          buildExistingLinkUrl={(link) =>
            logic.buildPublicSharedThreadUrl(link.publicToken, state.threadId)
          }
          onCopyLink={logic.createSharedThreadLink}
        />
      </PopoverPopup>
    </Popover>
  );
};
