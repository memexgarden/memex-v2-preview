import { useResponsiveOverlay } from "@/features/core/ui/components/responsive-menu/surface";
import { Input } from "@/features/core/ui/coss/input";
import { Spinner } from "@/features/core/ui/coss/spinner";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectPopup,
  SelectItem,
} from "@/features/core/ui/components/responsive-select";
import { Group } from "@/features/core/ui/coss/group";
import { Button } from "@/features/core/ui/coss/button";
import { AvatarFallback } from "@/features/core/ui/coss/avatar";
import { Avatar } from "@/features/core/ui/coss/avatar";
import { Alert } from "@/features/core/ui/coss/alert";
import {
  SHARE_DROPDOWN_BASE_HEIGHT,
  SHARE_DROPDOWN_CONTENT_GAP,
  SHARE_GRANT_SEPARATOR_TITLE_HEIGHT,
  SHARE_GRANT_USER_ROW_HEIGHT,
  SHARE_GRANT_SECTION_GAP,
} from "../utils/layout";
import { formatGrantRole } from "../utils/shared-source-format";
import { useLogic } from "@/features/core/logic/use-logic";
import type { NotesSharePlugin } from "./notes-share-plugin";
import { DashboardSelectOverlay1OpenPresentationLogic } from "./dashboard-select-overlay1-open-presentation-logic";
import {
  Menu,
  MenuPopup,
  MenuItem,
} from "@/features/core/ui/components/responsive-menu";
import type {
  SharedLibraryEntryLinkListItem,
  SharedLibraryEntryLinkPermission,
  SharedResourceGrantListItem,
} from "@app/common/features/sharing/types";
import { ChevronDownIcon, XIcon } from "@/features/icons/ui";
import { ShareGrantCachedAvatar } from "./cached-user-avatars";
const SHARE_ERROR_HEIGHT = 56;

function getShareDropdownHeight(userCount: number, hasError = false): number {
  if (userCount === 0) {
    return SHARE_DROPDOWN_BASE_HEIGHT + (hasError ? SHARE_ERROR_HEIGHT : 0);
  }

  return (
    SHARE_DROPDOWN_BASE_HEIGHT +
    SHARE_DROPDOWN_CONTENT_GAP +
    SHARE_GRANT_SEPARATOR_TITLE_HEIGHT +
    SHARE_GRANT_SECTION_GAP +
    SHARE_GRANT_USER_ROW_HEIGHT * userCount +
    SHARE_GRANT_SECTION_GAP * Math.max(0, userCount - 1) +
    (hasError ? SHARE_ERROR_HEIGHT : 0)
  );
}

export const ShareDropdownOverlayContent = ({
  shareState,
  shareLink,
  shareError,
  sharePermission,
  shareTitleInput,
  shareGrants,
  isShareInviteCopied,
  isShareInviteRoleMenuOpen,
  isSharePermissionSaving,
  isShareTitleSaving,
  removingGrantUserId,
  shareInviteRoleButtonElement,
  setShareInviteRoleButtonElement,
  portalContainer,
  setShareTitleInput,
  setShareInviteRoleMenuOpen,
  shareLogic,
}: {
  shareState: "idle" | "running" | "success" | "error";
  shareLink: SharedLibraryEntryLinkListItem | null;
  shareError: string | null;
  sharePermission: SharedLibraryEntryLinkPermission;
  shareTitleInput: string;
  shareGrants: SharedResourceGrantListItem[];
  isShareInviteCopied: boolean;
  isShareInviteRoleMenuOpen: boolean;
  isSharePermissionSaving: boolean;
  isShareTitleSaving: boolean;
  removingGrantUserId: string | null;
  shareInviteRoleButtonElement: HTMLButtonElement | null;
  setShareInviteRoleButtonElement: (element: HTMLButtonElement | null) => void;
  portalContainer?: HTMLElement | ShadowRoot;
  setShareTitleInput: (value: string) => void;
  setShareInviteRoleMenuOpen: (isOpen: boolean) => void;
  shareLogic: NotesSharePlugin;
}) => {
  const inviteRoleOverlay = useResponsiveOverlay({
    kind: "menu",
    isOpen: sharePermission === "invite_required" && isShareInviteRoleMenuOpen,
    targetRef: shareInviteRoleButtonElement,
    placement: "bottom-end",
    portalContainer,
    onClose: () => setShareInviteRoleMenuOpen(false),
  });
  const { logic: presentationLogic1, state: presentationState1 } = useLogic({
    LogicClass: DashboardSelectOverlay1OpenPresentationLogic,
    deps: { selectOverlay1Open: false },
  });
  const selectOverlay1Open = presentationState1.selectOverlay1Open;
  const selectOverlay1SetOpen = presentationLogic1.setSelectOverlay1Open;
  const selectOverlay1 = useResponsiveOverlay({
    kind: "select",
    isOpen: selectOverlay1Open,
    portalContainer,
    onClose: () => selectOverlay1SetOpen(false),
  });
  const shareDropdownHeight =
    shareState === "running"
      ? SHARE_DROPDOWN_BASE_HEIGHT
      : getShareDropdownHeight(shareGrants.length, shareError != null);

  const content = (
    <div
      data-feature-part="ShareDropdownContent"
      className="flex flex-col h-37.5 p-3 overflow-hidden"
      data-testid="notes-share-dropdown"
    >
      <>
        {shareState === "running" ? (
          <div
            data-feature-part="ShareDropdownLoading"
            className="flex flex-1 items-center justify-center min-h-full"
            key="loading"
            data-testid="notes-share-loading"
          >
            <Spinner role="status" aria-label="Loading" />
          </div>
        ) : shareState === "error" ? (
          <div
            data-feature-part="ShareDropdownAnimatedStack"
            className="flex flex-col gap-3"
            key="error"
          >
            <Alert data-feature-part="ShareDropdownErrorText">
              {shareError ?? "Failed to create shared viewer link"}
            </Alert>
          </div>
        ) : (
          <div
            data-feature-part="ShareDropdownAnimatedStack"
            className="flex flex-col gap-3"
            key="content"
          >
            <div
              data-feature-part="ShareDropdownAnimatedItem"
              className="min-w-0"
            >
              <div
                data-feature-part="ShareAccessSetting"
                className="flex items-center justify-between gap-2"
              >
                <span data-feature-part="ShareAccessSettingLabel">
                  Anyone with link
                </span>
                <Select<string | number>
                  {...selectOverlay1.rootProps}
                  {...selectOverlay1.modalProps}
                  open={selectOverlay1Open}
                  onOpenChange={(open, details) => {
                    if (open) selectOverlay1SetOpen(open);
                    else selectOverlay1.rootProps.onOpenChange(open, details);
                  }}
                  value={
                    sharePermission ??
                    [
                      {
                        value: "read",
                        label: "Can view",
                      },
                      {
                        value: "collaborate",
                        label: "Can collaborate",
                      },
                      {
                        value: "invite_required",
                        label: "Needs invite",
                      },
                    ][0]?.value ??
                    null
                  }
                  items={[
                    {
                      value: "read",
                      label: "Can view",
                    },
                    {
                      value: "collaborate",
                      label: "Can collaborate",
                    },
                    {
                      value: "invite_required",
                      label: "Needs invite",
                    },
                  ]}
                  onValueChange={(value: string | number | null) =>
                    shareLogic.selectSharePermission(value)
                  }
                  disabled={!shareLink || isSharePermissionSaving}
                >
                  <div
                    data-feature-part="ShareAccessSelect"
                    className="shrink-0 basis-37 w-37"
                  >
                    <SelectTrigger
                      aria-label={"Anyone with link access"}
                      aria-labelledby={undefined}
                      size="sm"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup
                      aria-label="Anyone with link"
                      {...selectOverlay1.positionProps}
                      portalProps={selectOverlay1.portalProps}
                      {...selectOverlay1.popupProps}
                      {...selectOverlay1.focusProps}
                      alignItemWithTrigger={false}
                    >
                      {[
                        {
                          value: "read",
                          label: "Can view",
                        },
                        {
                          value: "collaborate",
                          label: "Can collaborate",
                        },
                        {
                          value: "invite_required",
                          label: "Needs invite",
                        },
                      ].map((option) => (
                        <SelectItem
                          key={option.value}
                          value={option.value}
                          disabled={
                            "disabled" in option && option.disabled === true
                          }
                        >
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </div>
                </Select>
              </div>
            </div>
            <div
              data-feature-part="ShareDropdownAnimatedItem"
              className="min-w-0"
            >
              <Group>
                <Button
                  size="sm"
                  aria-expanded={
                    sharePermission === "invite_required"
                      ? isShareInviteRoleMenuOpen
                      : undefined
                  }
                  onClick={shareLogic.toggleInviteRoleMenuOrCopyLink}
                  variant="default"
                  disabled={!shareLink || isSharePermissionSaving}
                >
                  {isShareInviteCopied
                    ? "Copied"
                    : sharePermission === "invite_required"
                      ? "Copy Invite"
                      : "Copy Link"}
                </Button>
                {sharePermission === "invite_required" ? (
                  <Button
                    variant="default"
                    size="icon-sm"
                    disabled={!shareLink || isSharePermissionSaving}
                    aria-label="Choose invite access"
                    aria-expanded={isShareInviteRoleMenuOpen}
                    ref={setShareInviteRoleButtonElement}
                    onClick={() =>
                      setShareInviteRoleMenuOpen(!isShareInviteRoleMenuOpen)
                    }
                  >
                    <ChevronDownIcon className="shrink-0" />
                  </Button>
                ) : null}
              </Group>
              {sharePermission === "invite_required" &&
              isShareInviteRoleMenuOpen &&
              shareInviteRoleButtonElement ? (
                <Menu {...inviteRoleOverlay.rootProps} modal={false}>
                  <MenuPopup
                    anchor={shareInviteRoleButtonElement}
                    aria-label="Choose invite access"
                    {...inviteRoleOverlay.positionProps}
                    portalProps={inviteRoleOverlay.portalProps}
                    {...inviteRoleOverlay.popupProps}
                    {...inviteRoleOverlay.focusProps}
                    {...inviteRoleOverlay.menuPopupProps}
                  >
                    {[
                      {
                        id: "read",
                        label: "Read access",
                        action: () => {
                          setShareInviteRoleMenuOpen(false);
                          void shareLogic.copyShareInviteLink("read");
                        },
                      },
                      {
                        id: "collaborate",
                        label: "Collaborate access",
                        action: () => {
                          setShareInviteRoleMenuOpen(false);
                          void shareLogic.copyShareInviteLink("collaborate");
                        },
                      },
                    ].map((item) => (
                      <MenuItem
                        key={item.id}
                        closeOnClick={false}
                        onClick={item.action}
                      >
                        {item.label}
                      </MenuItem>
                    ))}
                  </MenuPopup>
                </Menu>
              ) : null}
            </div>
            <div
              data-feature-part="ShareDropdownAnimatedItem"
              className="min-w-0"
            >
              <Input
                data-feature-part="ShareTitleField"
                className="w-full"
                value={shareTitleInput}
                placeholder="Optional link title"
                aria-label="Optional link title"
                size="sm"
                disabled={!shareLink || isShareTitleSaving}
                onChange={(event) => setShareTitleInput(event.target.value)}
                onKeyDown={shareLogic.handleShareTitleKeyDown}
                onBlur={() => {
                  void shareLogic.saveShareTitle(shareTitleInput);
                }}
              />
            </div>
            {shareError ? (
              <div
                data-feature-part="ShareDropdownAnimatedItem"
                className="min-w-0"
              >
                <Alert data-feature-part="ShareDropdownErrorText">
                  {shareError}
                </Alert>
              </div>
            ) : null}
            {shareGrants.length > 0 ? (
              <div
                data-feature-part="ShareGrantSection"
                className="flex flex-col gap-1"
              >
                <div
                  data-feature-part="ShareGrantSectionTitle"
                  className="flex items-center gap-1 text-foreground min-h-5"
                >
                  <span data-feature-part="ShareGrantTitleText">
                    Available to
                  </span>
                  <span data-feature-part="ShareGrantCount">
                    {shareGrants.length}
                  </span>
                </div>
                <div
                  data-feature-part="ShareGrantList"
                  className="flex flex-col gap-1"
                >
                  {shareGrants.map((grant) => (
                    <div
                      data-feature-part="ShareGrantRow"
                      className="flex items-center gap-2 min-h-8"
                      key={grant.userId}
                    >
                      <Avatar
                        data-feature-part="ShareGrantAvatarFrame"
                        className="w-7 h-7 shrink-0 relative overflow-hidden"
                      >
                        <AvatarFallback
                          data-feature-part="ShareGrantAvatarFallback"
                          className="absolute inset-0 w-7 h-7 flex items-center justify-center"
                        >
                          {" "}
                          {grant.profile?.name?.trim()?.slice(0, 2) ||
                            grant.name?.trim()?.slice(0, 2) ||
                            "AU"}
                        </AvatarFallback>
                        <ShareGrantCachedAvatar userId={grant.userId} />
                      </Avatar>
                      <div
                        data-feature-part="ShareGrantIdentity"
                        className="min-w-0 flex-1"
                      >
                        <div
                          data-feature-part="ShareGrantName"
                          className="overflow-hidden text-ellipsis"
                        >
                          {grant.profile?.name?.trim() ||
                            grant.name?.trim() ||
                            "Anonymous User"}
                        </div>
                      </div>
                      <span
                        data-feature-part="ShareGrantRole"
                        className="shrink-0"
                      >
                        {formatGrantRole(grant.role)}
                      </span>
                      <Button
                        data-feature-part="ShareGrantRemoveButton"
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0"
                        aria-label={`Remove ${grant.profile?.name?.trim() || grant.name?.trim() || "user"}`}
                        disabled={removingGrantUserId === grant.userId}
                        onClick={() => {
                          void shareLogic.removeShareGrant(grant);
                        }}
                      >
                        <XIcon size="16px" className="shrink-0" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </>
    </div>
  );
  return content;
};
