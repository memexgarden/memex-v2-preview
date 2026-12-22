import { Button } from "@/features/core/ui/coss/button";
import { AvatarFallback } from "@/features/core/ui/coss/avatar";
import { Avatar } from "@/features/core/ui/coss/avatar";
import { NotesListViewLogic } from "../notes-list-view-logic";
import type { NotesSharePlugin } from "./notes-share-plugin";
import { useUIContext } from "@/ui-scripts/context-provider";
import { ShareDisplayNameGateOverlay } from "@/features/user-profile/ui/share-display-name-gate";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { SquarePenIcon } from "@/features/icons";
export const NotesListDisplayNameGates = (props: {
  context: ReturnType<typeof useUIContext>;
  shareLogic: NotesSharePlugin;
  isShareDisplayNameGateOpen: boolean;
  isAnonymousDisplayNameGateOpen: boolean;
  setIsShareDisplayNameGateOpen: NotesListViewLogic["setShareDisplayNameGateOpen"];
  setIsShareDropdownOpen: NotesListViewLogic["setShareDropdownOpen"];
  setIsAnonymousDisplayNameGateOpen: NotesListViewLogic["setAnonymousDisplayNameGateOpen"];
}) => {
  const {
    context,
    shareLogic,
    isShareDisplayNameGateOpen,
    isAnonymousDisplayNameGateOpen,
    setIsShareDisplayNameGateOpen,
    setIsShareDropdownOpen,
    setIsAnonymousDisplayNameGateOpen,
  } = props;
  return (
    <>
      {isShareDisplayNameGateOpen ? (
        <ShareDisplayNameGateOverlay
          {...context}
          isOpen={isShareDisplayNameGateOpen}
          onCancel={() => {
            setIsShareDisplayNameGateOpen(false);
            setIsShareDropdownOpen(false);
          }}
          onSaved={shareLogic.createShareLinkAfterDisplayNameGate}
        />
      ) : null}
      {isAnonymousDisplayNameGateOpen ? (
        <ShareDisplayNameGateOverlay
          {...context}
          isOpen={isAnonymousDisplayNameGateOpen}
          title="Enter your username"
          displayNameRequiredError="Enter a username to continue."
          onCancel={() => {
            setIsAnonymousDisplayNameGateOpen(false);
          }}
          onSaved={() => {
            setIsAnonymousDisplayNameGateOpen(false);
          }}
        />
      ) : null}
    </>
  );
};

export const NotesListAnonymousUserHeader = (props: {
  setIsAnonymousDisplayNameGateOpen: NotesListViewLogic["setAnonymousDisplayNameGateOpen"];
}) => {
  const { setIsAnonymousDisplayNameGateOpen } = props;
  return (
    <div
      data-feature-part="AnonymousUserHeaderRow"
      className="hidden items-center justify-between gap-2"
      data-testid="notes-list-anonymous-user-header"
    >
      <div
        data-feature-part="AnonymousUserIdentity"
        className="flex items-center min-w-0 gap-2"
      >
        <Avatar
          aria-label="Anonymous User"
          data-testid="notes-list-anonymous-user-avatar"
        >
          <AvatarFallback>AU</AvatarFallback>
        </Avatar>
        <span
          data-feature-part="AnonymousUserName"
          className="min-w-0 overflow-hidden text-ellipsis"
        >
          Anonymous User
        </span>
      </div>
      <LazyTooltip
        render={
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setIsAnonymousDisplayNameGateOpen(true)}
          >
            <SquarePenIcon size="16px" className="shrink-0" />
            {"edit"}
          </Button>
        }
        side="top"
        align="center"
        sideOffset={4}
        content={"Edit name"}
      />
    </div>
  );
};
