import {
  type AriaRole,
  type HTMLAttributeAnchorTarget,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { Select } from "@/features/core/ui/components/responsive-select";
import { Button } from "@/features/core/ui/coss/button";
import { Badge } from "@/features/core/ui/coss/badge";
import {
  formatSharedSourceCurrentUserRole,
  getSharedSourceAccess,
  getSharedSourceTitle,
  getSharedSourceViewFavicon,
} from "../utils/shared-source-format";
import { NotesListLogic } from "./notes-list-logic";
import type { NotesSidebarSection } from "../types";
import { NotesListViewLogic } from "./notes-list-view-logic";
import type { NotesSharePlugin } from "./notes-share-plugin";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import { AvatarGroup, AvatarGroupCount } from "@/features/core/ui/coss/avatar";
import { AccessAvatarGroups } from "@/features/core/ui/components/access-avatar-groups";
import type { IconSource } from "@/features/icons/types";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import type { SharedNoteSourceListItem } from "@app/common/features/sharing/types";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { ChevronDownIcon, EyeIcon, Share2Icon } from "@/features/icons/ui";
import {
  CachedUserProfileAvatar,
  SourceParticipantAvatars,
} from "./cached-user-avatars";
import type { NotesListState } from "../utils/logic-types";
import type { NotesListViewLogicState } from "../utils/notes-list-view-state";
import {
  getNotesSourceCountsFromReferences,
  getSharedSourceParticipantName,
} from "../utils/notes-list-display-model";
const MY_NOTES_LABEL = "My Notes";

type ListMenuItem = {
  id?: string;
  label: ReactNode;
  content?: ReactNode;
  icon?: IconSource;
  iconComponent?: ReactNode;
  iconOriginalImage?: boolean;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
  selected?: boolean;
  testId?: string;
  tooltipContent?: ReactNode;
  tooltipPlacement?: import("@/features/core/ui/components/overlay").Placement;
  endAdornment?: ReactNode;
  role?: AriaRole;
  href?: string;
  target?: HTMLAttributeAnchorTarget;
  rel?: string;
  onClick: (event: MouseEvent<HTMLElement>) => void;
};

function getSharedSourceOptionTitle(source: SharedNoteSourceListItem) {
  const title = getSharedSourceTitle(source);
  if (source.resourceType !== "view") {
    return title;
  }

  const favicon = getSharedSourceViewFavicon(source);
  return (
    <span
      data-feature-part="SourceDropdownViewTitle"
      className="inline-flex items-center gap-1 min-w-0"
    >
      <span
        data-feature-part="SourceDropdownViewIcon"
        className="inline-flex items-center justify-center w-4.5 min-w-4.5 h-4.5"
        aria-hidden="true"
      >
        {favicon ?? <EyeIcon size="16px" className="shrink-0" />}
      </span>
      <span
        data-feature-part="SourceDropdownViewTitleText"
        className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"
      >
        {title}
      </span>
    </span>
  );
}

function getSelectedSourceButtonLabel(params: {
  selectedSharedSource: SharedNoteSourceListItem | undefined;
  selectedSharedResourceId: string | undefined;
  publicUserProfilesById: Record<string, PublicUserProfile>;
  requestProfile: (userId: string) => Promise<PublicUserProfile | null>;
}) {
  const {
    selectedSharedSource,
    selectedSharedResourceId,
    publicUserProfilesById,
    requestProfile,
  } = params;
  const selectedSourceButtonTitle =
    selectedSharedSource != null
      ? getSharedSourceTitle(selectedSharedSource)
      : selectedSharedResourceId != null
        ? "Shared notes"
        : MY_NOTES_LABEL;
  return selectedSharedSource != null ? (
    <span
      data-feature-part="SelectedSourceButtonLabel"
      className="inline-flex items-center gap-1 min-w-0 max-w-45"
    >
      <span
        data-feature-part="SelectedSourceButtonTitle"
        className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"
      >
        {selectedSourceButtonTitle}
      </span>
      <SourceParticipantAvatars
        source={selectedSharedSource}
        publicUserProfilesById={publicUserProfilesById}
        requestProfile={requestProfile}
      />
    </span>
  ) : (
    selectedSourceButtonTitle
  );
}

function buildSourceDropdownItems(params: {
  state: NotesListState;
  logic: NotesListLogic;
  shareLogic: NotesSharePlugin;
  sourceCounts: ReturnType<typeof getNotesSourceCountsFromReferences>;
  canShareCurrentContentEntity: boolean;
  selectedSidebarSection: NotesSidebarSection;
  setSelectedSidebarSection: NotesListViewLogic["setSelectedSidebarSection"];
  currentUserId: string | undefined;
  publicUserProfilesById: Record<string, PublicUserProfile>;
  requestProfile: (userId: string) => Promise<PublicUserProfile | null>;
}) {
  const {
    state,
    logic,
    shareLogic,
    sourceCounts,
    canShareCurrentContentEntity,
    selectedSidebarSection,
    setSelectedSidebarSection,
    currentUserId,
    publicUserProfilesById,
    requestProfile,
  } = params;
  const renderSourceDropdownAvatar = (
    userId: string,
    fallbackName: string,
    testId: string,
  ) => (
    <CachedUserProfileAvatar
      userId={userId}
      cache={publicUserProfilesById}
      fallbackName={fallbackName}
      requestProfile={requestProfile}
      title={fallbackName}
      testId={testId}
      avatarFallbackTestId={`${testId}-fallback`}
    />
  );
  const renderSharedSourceDropdownAvatar = (
    source: SharedNoteSourceListItem,
    userId: string,
  ) =>
    renderSourceDropdownAvatar(
      userId,
      getSharedSourceParticipantName({
        source,
        userId,
        publicUserProfilesById: publicUserProfilesById,
      }),
      `notes-source-shared-avatar-${source.sharedResourceId}-${userId}`,
    );
  const shouldShowShareMyNotesSourceAction =
    canShareCurrentContentEntity && state.sharedNoteSources.length === 0;
  const sourceDropdownItems: ListMenuItem[] = [
    {
      id: "my-notes",
      label: MY_NOTES_LABEL,
      endAdornment: (
        <Badge
          data-feature-part="SourceCountPill"
          aria-label={`${sourceCounts.myNotesCount} my notes`}
          className="inline-flex items-center justify-center pointer-events-none"
        >
          {sourceCounts.myNotesCount}
        </Badge>
      ),
      selected:
        selectedSidebarSection === "notes" &&
        state.selectedSource.type === "my",
      role: "menuitem",
      onClick: () => {
        setSelectedSidebarSection("notes");
        logic.setSourceDropdownOpen(false);
        void logic.selectMyNotes();
      },
      testId: "notes-source-my-notes",
    },
    ...(shouldShowShareMyNotesSourceAction
      ? [
          {
            id: "share-my-notes",
            label: "Share my Notes",
            icon: Share2Icon,
            role: "menuitem" as const,
            onClick: () => {
              logic.setSourceDropdownOpen(false);
              shareLogic.openShareDropdown();
            },
            testId: "notes-source-share-my-notes",
          },
        ]
      : []),
    ...state.sharedNoteSources.map((source) => ({
      id: source.sharedResourceId,
      label:
        source.resourceType === "view"
          ? `${getSharedSourceTitle(source)} ${formatSharedSourceCurrentUserRole(
              source,
              currentUserId,
            )}`
          : `Shared notes ${formatSharedSourceCurrentUserRole(
              source,
              currentUserId,
            )}`,
      content: (
        <span
          data-feature-part="SourceDropdownOption"
          className="flex flex-col min-w-0"
        >
          <span
            data-feature-part="SourceDropdownOptionTitle"
            className="min-w-0 overflow-hidden text-ellipsis"
          >
            {getSharedSourceOptionTitle(source)}
          </span>
        </span>
      ),
      endAdornment: (
        <>
          <span
            data-feature-part="SharedSourceAccessAvatars"
            className="inline-flex min-w-0"
          >
            <AccessAvatarGroups
              access={getSharedSourceAccess(source)}
              renderAvatar={(userId) =>
                renderSharedSourceDropdownAvatar(source, userId)
              }
              maxVisibleAvatars={3}
              writeTooltip="Contributors"
              readTooltip="Viewers"
            />
          </span>
          <Badge
            data-feature-part="SourceCountPill"
            aria-label={`${
              sourceCounts.sharedNotesCountByResourceId[
                source.sharedResourceId
              ] ?? 0
            } shared notes`}
            className="inline-flex items-center justify-center pointer-events-none"
          >
            {sourceCounts.sharedNotesCountByResourceId[
              source.sharedResourceId
            ] ?? 0}
          </Badge>
        </>
      ),
      multiline: true,
      selected:
        selectedSidebarSection === "notes" &&
        state.selectedSource.type === "sharedResource" &&
        state.selectedSource.sharedResourceId === source.sharedResourceId,
      role: "menuitem" as const,
      density: "roomy" as const,
      onClick: () => {
        setSelectedSidebarSection("notes");
        logic.setSourceDropdownOpen(false);
        void logic.selectSharedNoteSource(source.sharedResourceId);
      },
      testId: `notes-source-shared-${source.sharedResourceId}`,
    })),
  ];
  return sourceDropdownItems;
}

export const NotesListSourceDropdown = (props: {
  state: NotesListState;
  logic: NotesListLogic;
  shareLogic: NotesSharePlugin;
  sourceCounts: ReturnType<typeof getNotesSourceCountsFromReferences>;
  canShareCurrentContentEntity: boolean;
  selectedSidebarSection: NotesSidebarSection;
  setSelectedSidebarSection: NotesListViewLogic["setSelectedSidebarSection"];
  currentUserId: string | undefined;
  publicUserProfilesById: Record<string, PublicUserProfile>;
  requestProfile: (userId: string) => Promise<PublicUserProfile | null>;
  selectedSharedSource: SharedNoteSourceListItem | undefined;
  selectedSharedResourceId: string | undefined;
  sourceDropdownButtonElement: NotesListViewLogicState["sourceDropdownButtonElement"];
  setSourceDropdownButtonElement: NotesListViewLogic["setSourceDropdownButtonElement"];
  popoverBinding: ReturnType<typeof useOverlay>;
}) => {
  const {
    state,
    logic,
    selectedSharedSource,
    selectedSharedResourceId,
    sourceDropdownButtonElement,
    setSourceDropdownButtonElement,
    popoverBinding: popoverBinding3,
    publicUserProfilesById,
    requestProfile,
  } = props;
  const selectedSourceButtonLabel = getSelectedSourceButtonLabel({
    selectedSharedSource,
    selectedSharedResourceId,
    publicUserProfilesById,
    requestProfile,
  });
  const sourceDropdownItems = buildSourceDropdownItems({
    state,
    logic,
    shareLogic: props.shareLogic,
    sourceCounts: props.sourceCounts,
    canShareCurrentContentEntity: props.canShareCurrentContentEntity,
    selectedSidebarSection: props.selectedSidebarSection,
    setSelectedSidebarSection: props.setSelectedSidebarSection,
    currentUserId: props.currentUserId,
    publicUserProfilesById,
    requestProfile,
  });
  return (
    <>
      <LazyTooltip
        render={
          <Button
            variant="outline"
            size={selectedSharedSource ? "default" : "sm"}
            ref={setSourceDropdownButtonElement}
            onClick={() =>
              logic.setSourceDropdownOpen(!state.isSourceDropdownOpen)
            }
          >
            <ChevronDownIcon size="16px" className="shrink-0" />
            {selectedSourceButtonLabel}
          </Button>
        }
        side="top"
        align="center"
        sideOffset={4}
        content={"Select notes source"}
      />
      {state.isSourceDropdownOpen ? (
        <Popover {...popoverBinding3.rootProps} modal={false}>
          <PopoverPopup
            anchor={sourceDropdownButtonElement}
            {...popoverBinding3.positionProps}
            portalProps={popoverBinding3.portalProps}
            {...popoverBinding3.popupProps}
            {...popoverBinding3.focusProps}
            className="w-70"
          >
            <div data-feature-part={"NotesSourceListMenu"}>
              {sourceDropdownItems.map((item, index) => (
                <Button
                  key={item.id ?? index}
                  variant="ghost"
                  disabled={item.disabled}
                  aria-label={item.ariaLabel}
                  title={item.title}
                  data-testid={item.testId}
                  onClick={item.onClick}
                  aria-pressed={item.selected}
                  className="w-full justify-start"
                  render={
                    item.href
                      ? (buttonProps) => (
                          <a
                            {...buttonProps}
                            href={item.href}
                            target={item.target}
                            rel={item.rel}
                            aria-label={item.title}
                          >
                            {buttonProps.children}
                          </a>
                        )
                      : undefined
                  }
                >
                  <>
                    {item.iconComponent ??
                      (item.icon ? (
                        <SourceIcon
                          icon={item.icon}
                          originalImage={item.iconOriginalImage}
                        />
                      ) : null)}
                    <span>{item.content ?? item.label}</span>
                    {item.endAdornment}
                  </>
                </Button>
              ))}
            </div>
          </PopoverPopup>
        </Popover>
      ) : null}
    </>
  );
};
