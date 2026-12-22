import { getSpecialTagTypeFromTag } from "@app/common/features/content-tags/types";
import {
  insertOrderedItemBeforeIndex,
  DEFAULT_SPACE_BETWEEN,
  DEFAULT_KEY,
} from "./item-order";
import type { ResourceRowMenuAction } from "@/features/core/ui/components/resource-row";
import type {
  ViewExpression,
  ViewListItem,
} from "@app/common/features/views/types";
import {
  collectViewExpressionTagIds,
  getViewExpressionFamily,
} from "@app/common/features/views/types";
import type { FolderMemberType } from "@app/common/features/tag-picker/types";
import {
  getAvailableTagFolders,
  getAvailableViews,
  getRootFolderId,
  getViewTagIds,
  getViewTagEntities,
  isSpecialFolderId,
  getTagEntityById,
  shouldEnableListModeToggle,
} from "../ui/tree-model";
import { getVisibleNodes } from "../ui/visible-nodes";
import { BotIcon, SquarePenIcon } from "@/features/icons/ui";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";
import type { TagPickerTreeNode } from "../ui/tag-picker-logic-types";

type TagPickerSelectorsDeps = Pick<
  TagPickerOperationContext,
  "getState" | "getSnapshot"
>;

export function getTagOwnerUserId(
  ctx: TagPickerSelectorsDeps,
  tagId: string,
): string | undefined {
  const ownerUserId = getTagEntityById(
    tagId,
    ctx.getSnapshot(),
  )?.user_id?.trim();
  return ownerUserId ? ownerUserId : undefined;
}

export function getSharedTagOwnerView(
  ctx: TagPickerSelectorsDeps,
  tagId: string,
  snapshot = ctx.getSnapshot(),
): ViewListItem | undefined {
  const currentUserId = snapshot.globalState.user?.id?.trim();
  if (!currentUserId) {
    return undefined;
  }

  return getAvailableViews(snapshot).find((view) => {
    return (
      (view.accessRole === "viewer" || view.accessRole === "writer") &&
      getViewTagIds(view).includes(tagId)
    );
  });
}

function getTagExpressionOperators(
  expression: ViewExpression,
): Array<"AND" | "OR"> {
  if (expression.type === "tag") {
    return [];
  }
  if (expression.type === "not") {
    return getTagExpressionOperators(expression.child);
  }
  if (expression.type !== "group") {
    return [];
  }

  if (
    getViewExpressionFamily(expression) === "tag" &&
    collectViewExpressionTagIds(expression).length > 1
  ) {
    return [expression.operator];
  }

  const directTagCount = expression.children.filter(
    (child) => child.type === "tag",
  ).length;
  const directOperators = directTagCount > 1 ? [expression.operator] : [];

  return [
    ...directOperators,
    ...expression.children.flatMap((child) => getTagExpressionOperators(child)),
  ];
}

export function isAndTagView(view: ViewListItem): boolean {
  return (
    getViewTagIds(view).length > 1 &&
    getTagExpressionOperators(view.scope.expression).includes("AND")
  );
}

export function shouldEnableViewMode(
  ctx: TagPickerSelectorsDeps,
  snapshot = ctx.getSnapshot(),
): boolean {
  return (
    snapshot.props.displayContext === "searchFilters" &&
    Boolean(snapshot.props.contentIds?.length)
  );
}

export function shouldShowListModeToggle(
  ctx: TagPickerSelectorsDeps,
  snapshot = ctx.getSnapshot(),
): boolean {
  return (
    snapshot.props.forcedListMode == null &&
    shouldEnableListModeToggle(snapshot)
  );
}

export function getVisibleViews(
  ctx: TagPickerSelectorsDeps,
  snapshot = ctx.getSnapshot(),
): ViewListItem[] {
  const query = snapshot.state.query.trim().toLowerCase();
  const views = getAvailableViews(snapshot);

  if (!query) {
    return views;
  }

  return views.filter((view) => {
    const tagText = getViewTagEntities(view, snapshot)
      .map((tag) => tag.name)
      .join(" ");
    return [view.title, view.description, tagText]
      .join(" ")
      .toLowerCase()
      .includes(query);
  });
}

export function getVisibleTagHitCount(ctx: TagPickerSelectorsDeps): number {
  return getVisibleNodes(ctx.getSnapshot()).filter(
    (node) => node.type === "tag",
  ).length;
}

export function getVisibleViewHitCount(ctx: TagPickerSelectorsDeps): number {
  return getVisibleViews(ctx).length;
}

export function getViewById(
  ctx: TagPickerSelectorsDeps,
  viewId: string,
  snapshot = ctx.getSnapshot(),
): ViewListItem | undefined {
  return getAvailableViews(snapshot).find(
    (candidate) => candidate.id === viewId,
  );
}

export function getSelectedNode(
  ctx: TagPickerSelectorsDeps,
): TagPickerTreeNode | undefined {
  if (!ctx.getState().focusedRowId) return undefined;
  const visible = getVisibleNodes(ctx.getSnapshot());
  return visible.find((n) => n.rowId === ctx.getState().focusedRowId);
}

export function isSpecialTag(
  ctx: TagPickerSelectorsDeps,
  tagId: string,
  snapshot = ctx.getSnapshot(),
): boolean {
  if (isSpecialFolderId(tagId)) {
    return true;
  }
  const tag = getTagEntityById(tagId, snapshot);
  return getSpecialTagTypeFromTag(tag) != null;
}

export function isFavoriteMember(
  ctx: TagPickerSelectorsDeps,
  id: string,
  type: FolderMemberType,
): boolean {
  const rootFolderId =
    ctx.getState().favoriteAddFolderId ?? getRootFolderId(ctx.getSnapshot());
  const rootFolder = getAvailableTagFolders(ctx.getSnapshot())[rootFolderId];

  return (
    rootFolder?.members.some(
      (member) => member.id === id && member.type === type,
    ) ?? false
  );
}

export function getViewMenuActions(
  ctx: TagPickerSelectorsDeps,
  view: ViewListItem,
  snapshot = ctx.getSnapshot(),
): ResourceRowMenuAction[] {
  const actions: ResourceRowMenuAction[] = [
    {
      id: "add-view-to-ai",
      label: "Add to AI",
      icon: BotIcon,
    },
  ];

  if (view.accessRole === "owner" && snapshot.props.onEditView) {
    actions.push({
      id: "edit-view",
      label: "Edit",
      icon: SquarePenIcon,
    });
  }

  return actions;
}

export function getFavoriteTopPosition(
  ctx: TagPickerSelectorsDeps,
  itemId: string,
  folderId?: string,
): number {
  const rootFolderId = folderId ?? getRootFolderId(ctx.getSnapshot());
  const rootFolder = getAvailableTagFolders(ctx.getSnapshot())[rootFolderId];
  const branchItems =
    rootFolder?.members
      .filter((child) => child.id !== itemId)
      .map((child) => ({ id: child.id, key: child.position }))
      .sort((a, b) => a.key - b.key) ?? [];

  if (branchItems.length === 0) {
    return DEFAULT_KEY;
  }

  if (branchItems[0].key <= 0) {
    return branchItems[0].key - DEFAULT_SPACE_BETWEEN;
  }

  return insertOrderedItemBeforeIndex(
    branchItems,
    itemId,
    0,
    DEFAULT_SPACE_BETWEEN,
  ).create.key;
}
