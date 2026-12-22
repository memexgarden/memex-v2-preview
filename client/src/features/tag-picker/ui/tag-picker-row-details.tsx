import { X_BOOKMARK_FOLDER_TAG_TYPE } from "@app/common/features/content-tags/types";
import Icon from "@/features/core/ui/components/icon";
import type { ResourceRowMenuAction } from "@/features/core/ui/components/resource-row";
import type { ResourcePickerRow } from "@/features/core/ui/components/resource-picker/types";
import {
  BotIcon,
  ListPlusIcon,
  SquarePenIcon,
  Trash2Icon,
  XIcon,
} from "@/features/icons/ui";
import { SharedTagOwnerAvatar } from "./tag-picker-shared-tag-owner-avatar";
import type { TagPickerLogic } from "./tag-picker-logic";
import type {
  TagPickerLogicState,
  TagPickerTreeNode,
} from "./tag-picker-logic-types";
import type { TagPickerRenderSnapshot } from "./tree-model";

export function buildTagNodeRowDetails({
  tagNode,
  state,
  logic,
  renderSnapshot,
  isReadOnly,
  isMobileEditMode,
  allowAutoTagRuleActions,
  currentUserId,
  selectedTagIds,
}: {
  tagNode: TagPickerTreeNode;
  state: TagPickerLogicState;
  logic: TagPickerLogic;
  renderSnapshot: TagPickerRenderSnapshot;
  isReadOnly: boolean;
  isMobileEditMode: boolean;
  allowAutoTagRuleActions: boolean;
  currentUserId: string | undefined;
  selectedTagIds: ReadonlySet<string>;
}): Partial<ResourcePickerRow> {
  const isCreationItem =
    tagNode.type === "create-tag" || tagNode.type === "create-folder";
  const isStaticFolderMember = tagNode.type === "view";
  const isRemovableFavoriteMember =
    !isReadOnly &&
    state.listMode === "favourites" &&
    !tagNode.isPinnedSelection &&
    (tagNode.type === "tag" || tagNode.type === "view");
  const viewForNode =
    tagNode.type === "view"
      ? logic.getViewById(tagNode.id, renderSnapshot)
      : undefined;
  const sharedTagOwnerView =
    tagNode.type === "tag"
      ? logic.getSharedTagOwnerView(tagNode.id, renderSnapshot)
      : undefined;
  const sharedTagOwnerUserId =
    tagNode.type === "tag" ? tagNode.user_id?.trim() : undefined;
  const isNonOwnedTag =
    tagNode.type === "tag" &&
    sharedTagOwnerUserId != null &&
    currentUserId != null &&
    sharedTagOwnerUserId !== currentUserId;
  const sharedTagOwnerAvatar = isNonOwnedTag ? (
    <SharedTagOwnerAvatar
      view={sharedTagOwnerView}
      userId={sharedTagOwnerUserId}
    />
  ) : undefined;
  const tagForNode =
    tagNode.type === "tag"
      ? logic.getTagEntityById(tagNode.id, renderSnapshot)
      : undefined;
  const rowMenuActions: ResourceRowMenuAction[] = [];
  if (isRemovableFavoriteMember) {
    rowMenuActions.push({
      id: "remove-from-favourites",
      label: "Remove from favourites",
      icon: XIcon,
    });
  }
  if (tagNode.type === "view" && viewForNode != null) {
    rowMenuActions.push(
      ...logic.getViewMenuActions(viewForNode, renderSnapshot),
    );
  }
  if (tagNode.type === "tag" && !isCreationItem) {
    if (
      !isReadOnly &&
      !isNonOwnedTag &&
      !logic.isSpecialTag(tagNode.id, renderSnapshot)
    ) {
      rowMenuActions.push({
        id: "edit",
        label: "Edit",
        icon: SquarePenIcon,
      });
      rowMenuActions.push({
        id: "delete",
        label: "Delete",
        icon: Trash2Icon,
      });
    }
    if (
      allowAutoTagRuleActions &&
      !isNonOwnedTag &&
      !logic.isSpecialTag(tagNode.id, renderSnapshot)
    ) {
      rowMenuActions.push({
        id: "add-auto-tag-rule",
        label: "Add Rule",
        icon: ListPlusIcon,
      });
    }
    rowMenuActions.push({
      id: "add-to-ai",
      label: "Add to AI",
      icon: BotIcon,
      tooltip: "Ask questions about anything with this tag",
    });
  }
  if (tagNode.type === "folder" && !isCreationItem && !isReadOnly) {
    if (!logic.isSpecialTag(tagNode.id, renderSnapshot)) {
      rowMenuActions.push({ id: "edit", label: "Edit" });
      rowMenuActions.push({ id: "delete", label: "Delete" });
    }
  }

  const showMobileRowEditActions =
    isMobileEditMode && !isCreationItem && !isStaticFolderMember && !isReadOnly;

  return {
    ...(tagForNode?.tag_type === X_BOOKMARK_FOLDER_TAG_TYPE
      ? {
          leadingIcon: <Icon icon={"xLogo"} size={"14px"} />,
          subtitle: "X folder",
        }
      : {}),
    view: viewForNode,
    tag: tagForNode,
    writerGrants:
      viewForNode?.sharing?.grants.filter((grant) => grant.role === "writer") ??
      [],
    trailingContent:
      !isCreationItem && !isStaticFolderMember
        ? sharedTagOwnerAvatar
        : undefined,
    menuButtonPosition:
      sharedTagOwnerAvatar != null ? "beforeTrailing" : undefined,
    menuActions: rowMenuActions,
    menuAriaLabel: `${tagNode.type === "folder" ? "Folder" : tagNode.type === "view" ? "View" : "Tag"} actions for "${tagNode.name}"`,
    viewTagRows:
      viewForNode != null
        ? logic
            .getViewTagEntities(viewForNode, renderSnapshot)
            .map((tag, tagIndex) => {
              const rowId = `${tagNode.rowId}-tag-${tag.id}-${tagIndex}`;
              const sharedTagOwnerView = logic.getSharedTagOwnerView(
                tag.id,
                renderSnapshot,
              );
              const sharedTagOwnerUserId = tag.user_id?.trim();
              const isNonOwnedTag =
                sharedTagOwnerUserId != null &&
                currentUserId != null &&
                sharedTagOwnerUserId !== currentUserId;
              const sharedTagOwnerAvatar = isNonOwnedTag ? (
                <SharedTagOwnerAvatar
                  view={sharedTagOwnerView}
                  userId={sharedTagOwnerUserId}
                />
              ) : undefined;
              const menuActions: ResourceRowMenuAction[] = [];
              if (
                allowAutoTagRuleActions &&
                !isNonOwnedTag &&
                !logic.isSpecialTag(tag.id, renderSnapshot)
              ) {
                menuActions.push({
                  id: "add-auto-tag-rule",
                  label: "Add Rule",
                  icon: ListPlusIcon,
                });
              }
              if (
                !isReadOnly &&
                !isNonOwnedTag &&
                !logic.isSpecialTag(tag.id, renderSnapshot)
              ) {
                menuActions.push({
                  id: "delete",
                  label: "Delete",
                  icon: Trash2Icon,
                });
              }
              menuActions.push({
                id: "add-to-ai",
                label: "Add to AI",
                icon: BotIcon,
                tooltip: "Ask questions about anything with this tag",
              });
              return {
                id: tag.id,
                rowId,
                type: "tag" as const,
                title: tag.name,
                selected: selectedTagIds.has(tag.id),
                depth: tagNode.depth + 1,
                dropTarget: state.dropTargetRowId === rowId,
                dropPosition:
                  state.dropTargetRowId === rowId
                    ? state.dropPosition
                    : undefined,
                dropDepth: state.dropDepth,
                tag,
                trailingContent: sharedTagOwnerAvatar,
                menuButtonPosition:
                  sharedTagOwnerAvatar != null ? "beforeTrailing" : undefined,
                menuActions,
                dataAttributes: {
                  "data-view-expanded-tag-row-id": rowId,
                },
              };
            })
        : undefined,
  };
}
