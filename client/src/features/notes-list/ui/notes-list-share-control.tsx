import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { Button } from "@/features/core/ui/coss/button";
import { NotesListViewLogic } from "./notes-list-view-logic";
import type { NotesSharePlugin } from "./notes-share-plugin";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { Share2Icon } from "@/features/icons/ui";
import { ShareDropdownOverlayContent } from "./share-dropdown-overlay-content";
import type { NotesListViewLogicState } from "../utils/notes-list-view-state";
export const NotesListShareControl = (props: {
  shareLogic: NotesSharePlugin;
  viewState: NotesListViewLogicState;
  popoverBinding: ReturnType<typeof useOverlay>;
  viewLogic: NotesListViewLogic;
  portalContainer: HTMLElement | ShadowRoot | undefined;
}) => {
  const {
    shareLogic,
    viewState,
    popoverBinding: popoverBinding4,
    viewLogic,
    portalContainer,
  } = props;
  const {
    setShareButtonElement,
    setShareInviteRoleButtonElement,
    setShareTitleInput,
  } = viewLogic;
  const setIsShareInviteRoleMenuOpen = viewLogic.setShareInviteRoleMenuOpen;
  const {
    shareState,
    shareError,
    isShareDropdownOpen,
    shareLink,
    shareGrants,
    isShareInviteCopied,
    isShareInviteRoleMenuOpen,
    isSharePermissionSaving,
    sharePermission,
    shareTitleInput,
    isShareTitleSaving,
    removingGrantUserId,
    shareInviteRoleButtonElement,
    shareButtonElement,
  } = viewState;
  return (
    <>
      <LazyTooltip
        render={
          <Button
            variant="outline"
            size="sm"
            ref={setShareButtonElement}
            onClick={shareLogic.openShareDropdown}
          >
            <Share2Icon size="16px" className="shrink-0" />
            {"Share"}
          </Button>
        }
        side="top"
        align="center"
        sideOffset={4}
        content={"Share notes"}
      />
      {isShareDropdownOpen ? (
        <Popover {...popoverBinding4.rootProps} modal={false}>
          <PopoverPopup
            anchor={shareButtonElement}
            {...popoverBinding4.positionProps}
            portalProps={popoverBinding4.portalProps}
            {...popoverBinding4.popupProps}
            {...popoverBinding4.focusProps}
            className="w-80 overflow-hidden"
          >
            <ShareDropdownOverlayContent
              shareState={shareState}
              shareLink={shareLink}
              shareError={shareError}
              sharePermission={sharePermission}
              shareTitleInput={shareTitleInput}
              shareGrants={shareGrants}
              isShareInviteCopied={isShareInviteCopied}
              isShareInviteRoleMenuOpen={isShareInviteRoleMenuOpen}
              isSharePermissionSaving={isSharePermissionSaving}
              isShareTitleSaving={isShareTitleSaving}
              removingGrantUserId={removingGrantUserId}
              shareInviteRoleButtonElement={shareInviteRoleButtonElement}
              setShareInviteRoleButtonElement={setShareInviteRoleButtonElement}
              portalContainer={portalContainer}
              setShareTitleInput={setShareTitleInput}
              shareLogic={shareLogic}
              setShareInviteRoleMenuOpen={setIsShareInviteRoleMenuOpen}
            />
          </PopoverPopup>
        </Popover>
      ) : null}
    </>
  );
};
