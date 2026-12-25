import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import {
  pushOrderedItem,
  insertOrderedItemBeforeIndex,
  OrderedItem,
  DEFAULT_SPACE_BETWEEN,
  DEFAULT_KEY,
} from "./item-order";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import {
  getAvailableTagFolders,
  getRootFolderId,
  getTagEntityById,
} from "../ui/tree-model";
import { getVisibleNodes } from "../ui/visible-nodes";
import { cancelRename, expandFolder } from "./tag-picker-view-state-operations";
import { focusSearch } from "./tag-picker-context-queries";
import { isSpecialTag } from "./tag-picker-selectors";
import { setQuery } from "./tag-picker-search-operations";
import {
  assignTagToContentEntities,
  rememberRecentTagIds,
} from "./tag-picker-assignment-operations";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";
import type { TagPickerTreeNode } from "../ui/tag-picker-logic-types";
import { trackAccount } from "@/features/core/utils/track-account";
import { isFetchTransportError } from "@/features/core/utils/is-fetch-transport-error";

type TagPickerEntryOperationsDeps = Pick<
  TagPickerOperationContext,
  | "deps"
  | "runtime"
  | "getSignal"
  | "getState"
  | "setState"
  | "getInputs"
  | "getSnapshot"
  | "saveInOrder"
  | "executeTask"
>;

export function setEditingTag(
  ctx: TagPickerEntryOperationsDeps,
  node: TagPickerTreeNode,
) {
  if (isSpecialTag(ctx, node.id)) {
    return;
  }
  const tag = getTagEntityById(node.id, ctx.getSnapshot());
  const inputs = ctx.getInputs();
  if (tag && inputs.onEditTag) {
    inputs.onEditTag(tag);
    return;
  }
  ctx.setState({
    editingTagId: node.id,
    editingRowId: node.rowId,
    editingTagName: node.name,
  });
}

export async function confirmRename(
  ctx: TagPickerEntryOperationsDeps,
): Promise<void> {
  const { editingTagId, editingTagName, editingRowId } = ctx.getState();
  if (
    !editingTagId ||
    !editingTagName?.trim() ||
    isSpecialTag(ctx, editingTagId)
  ) {
    return;
  }

  const visible = getVisibleNodes(ctx.getSnapshot());
  const node = visible.find((n) => n.rowId === editingRowId);
  if (!node) return;

  const type = node.type === "folder" ? "folder" : "tag";

  cancelRename(ctx);

  return runBoundaryEffect(
    ctx.saveInOrder(
      "persist",
      cacheRead(() =>
        ctx.deps.globalLogic.plugins.tags.renameTagOrFolder({
          id: editingTagId,
          name: editingTagName,
          type,
        }),
      ),
    ),
  );
}

function saveNewEntry(
  ctx: TagPickerEntryOperationsDeps,
  entry: {
    id: string;
    name: string;
    type: "tag" | "folder";
    folderId: string;
    addToFolder: boolean;
    insertAtTop: boolean | undefined;
    contentIds: string[];
    onShown?: () => void;
  },
): Effect.Effect<string | undefined, unknown> {
  const { id, name, type, folderId, addToFolder, contentIds } = entry;
  return Effect.gen(function* () {
    const branchItems: OrderedItem[] = [];
    const folder = getAvailableTagFolders(ctx.getSnapshot())[folderId];
    if (addToFolder && folder) {
      folder.members.forEach((child) => {
        branchItems.push({ id: child.id, key: child.position });
      });
    }
    branchItems.sort((a, b) => a.key - b.key);
    const position = entry.insertAtTop
      ? branchItems.length > 0
        ? insertOrderedItemBeforeIndex(
            branchItems,
            id,
            0,
            DEFAULT_SPACE_BETWEEN,
          ).create.key
        : DEFAULT_KEY
      : pushOrderedItem(branchItems, id, undefined, DEFAULT_SPACE_BETWEEN)
          .create.key;

    const [createdId] = yield* Effect.all(
      [
        cacheRead(() => {
          const creating = ctx.deps.globalLogic.plugins.tags.createTagOrFolder({
            id,
            name,
            type,
            parent_id: folderId,
            position,
            addToFolder,
          });
          entry.onShown?.();
          const { serverTagIds } = ctx.getState();
          if (
            type === "tag" &&
            serverTagIds != null &&
            !serverTagIds.includes(id)
          ) {
            ctx.setState({ serverTagIds: [id, ...serverTagIds] });
          }
          if (type === "tag" && contentIds.length > 0) {
            rememberRecentTagIds(ctx, [id]);
          }
          return creating;
        }),
        type === "tag"
          ? assignTagToContentEntities(ctx, id, name, contentIds)
          : Effect.void,
      ],
      { concurrency: "unbounded" },
    );
    return createdId;
  });
}

export async function createTagByName(
  ctx: TagPickerEntryOperationsDeps,
  name: string,
  type: "tag" | "folder" = "tag",
  options: {
    insertAtTop?: boolean;
    selectCreatedTag?: boolean;
    parentFolderId?: string;
    addToFavoritesList?: boolean;
  } = {},
) {
  const trimmed = name.trim();
  if (!trimmed) return;

  const signal = ctx.getSignal();
  const tagId = generateUUID();
  const { contentIds: inputContentIds } = ctx.getInputs();
  const contentIds = inputContentIds ? [...inputContentIds] : [];

  const addToFolder = type === "folder" || options.addToFavoritesList === true;
  const isSameAccount = trackAccount(() => ctx.deps.globalLogic.state);
  return runBoundaryEffect(
    ctx
      .saveInOrder(
        "persist",
        Effect.suspend(() => {
          const folderId =
            options.parentFolderId ?? getRootFolderId(ctx.getSnapshot());
          if (addToFolder) {
            expandFolder(ctx, folderId);
          }
          return saveNewEntry(ctx, {
            id: tagId,
            name: trimmed,
            type,
            folderId,
            addToFolder,
            insertAtTop: options.insertAtTop,
            contentIds,
            onShown: () => {
              const shouldSelectCreatedTag =
                options.selectCreatedTag ?? ctx.getInputs().selectCreatedTags;
              if (
                type === "tag" &&
                contentIds.length === 0 &&
                shouldSelectCreatedTag !== false
              ) {
                ctx.getInputs().onSelect?.({
                  id: tagId,
                  name: trimmed,
                  created_at: Date.now(),
                  updated_at: Date.now(),
                });
              }
            },
          });
        }),
      )
      .pipe(
        Effect.tap((createdId) =>
          Effect.sync(() => {
            if (!createdId || signal.aborted || !isSameAccount()) return;
            setQuery(ctx, "");
            if (type === "tag" && options.addToFavoritesList === true) {
              ctx.getInputs().onFavoriteAddComplete?.();
            }
          }),
        ),
        Effect.match({
          onSuccess: () => undefined,
          onFailure: (error) =>
            logCreationFailure(ctx, { error, inFolder: false }),
        }),
      ),
  );
}

/** The tags plugin shows and reports a refused save. This logs a failure of the picker itself. */
function logCreationFailure(
  ctx: TagPickerEntryOperationsDeps,
  details: { error: unknown; inFolder: boolean },
): void {
  ctx.deps.services.logger.error("Tag creation failed", details);
}

export function initiateChildCreation(
  ctx: TagPickerEntryOperationsDeps,
  folderId: string,
  type: "tag" | "folder",
) {
  ctx.setState({
    creatingInFolderId: folderId,
    creatingType: type,
    creatingAtTop: false,
    newEntryName: "",
    editingTagId: "new-entry",
    editingRowId: `${folderId}-new-entry`,
    query: "",
    expandedFolders: {
      ...ctx.getState().expandedFolders,
      [folderId]: true,
    },
    openPlusMenuFolderIds: new Set(),
    focusedRowId: `${folderId}-new-entry`,
  });
}

export function cancelNewEntry(
  ctx: TagPickerEntryOperationsDeps,
  options?: {
    resetQuery?: boolean;
    itemToFocusId?: string;
  },
) {
  ctx.setState({
    creatingInFolderId: undefined,
    creatingType: undefined,
    creatingAtTop: undefined,
    newEntryName: undefined,
    editingTagId: undefined,
    editingRowId: undefined,
  });
  if (options?.resetQuery) {
    setQuery(ctx, "");
  }
  if (options?.itemToFocusId) {
    const visible = getVisibleNodes(ctx.getSnapshot());
    const node = visible.find((n) => n.id === options.itemToFocusId);
    if (node) ctx.setState({ focusedRowId: node.rowId });
  }
}

export async function confirmNewEntry(ctx: TagPickerEntryOperationsDeps) {
  const { creatingInFolderId, creatingType, creatingAtTop, newEntryName } =
    ctx.getState();
  if (!creatingInFolderId || !creatingType || !newEntryName?.trim()) {
    cancelNewEntry(ctx);
    return;
  }

  const trimmed = newEntryName.trim();
  const tagId = generateUUID();
  const { contentIds: inputContentIds } = ctx.getInputs();
  const contentIds = inputContentIds ? [...inputContentIds] : [];

  cancelNewEntry(ctx, { itemToFocusId: tagId });

  return runBoundaryEffect(
    ctx
      .saveInOrder(
        "persist",
        saveNewEntry(ctx, {
          id: tagId,
          name: trimmed,
          type: creatingType,
          folderId: creatingInFolderId,
          addToFolder: true,
          insertAtTop: creatingAtTop,
          contentIds,
        }),
      )
      .pipe(
        Effect.match({
          onSuccess: () => undefined,
          onFailure: (error) =>
            logCreationFailure(ctx, { error, inFolder: true }),
        }),
      ),
  );
}

function deleteItem(
  ctx: TagPickerEntryOperationsDeps,
  id: string,
  type: "tag" | "folder",
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    const requestId = ctx.runtime.latestServerTagSearchRequestId;
    const tagIds = ctx.getState().serverTagIds;
    const tagIndex = type === "tag" ? (tagIds?.indexOf(id) ?? -1) : -1;
    if (tagIds != null && tagIndex >= 0) {
      ctx.setState({
        serverTagIds: tagIds.filter((tagId) => tagId !== id),
      });
    }

    return ctx
      .saveInOrder(
        "persist",
        cacheRead(() =>
          ctx.deps.globalLogic.plugins.tags.deleteTagOrFolder({ id, type }),
        ),
      )
      .pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            const currentTagIds = ctx.getState().serverTagIds;
            if (
              !ctx.getSignal().aborted &&
              requestId === ctx.runtime.latestServerTagSearchRequestId &&
              tagIndex >= 0 &&
              currentTagIds != null &&
              !currentTagIds.includes(id)
            ) {
              ctx.setState({
                serverTagIds: [
                  ...currentTagIds.slice(0, tagIndex),
                  id,
                  ...currentTagIds.slice(tagIndex),
                ],
              });
            }
          }),
        ),
      );
  });
}

export function requestDeleteItem(
  ctx: TagPickerEntryOperationsDeps,
  item: {
    id: string;
    name: string;
    type: "tag" | "folder";
  },
) {
  if (isSpecialTag(ctx, item.id)) {
    return;
  }
  cancelRename(ctx);
  ctx.setState({
    pendingDeleteItem: item,
    deletePendingItemState: "pristine",
    deletePendingItemError: null,
  });
}

export function cancelPendingDeleteItem(ctx: TagPickerEntryOperationsDeps) {
  if (ctx.getState().deletePendingItemState === "running") {
    return;
  }
  ctx.setState({
    pendingDeleteItem: undefined,
    deletePendingItemState: "pristine",
    deletePendingItemError: null,
  });
}

export function requestRemoveMember(
  ctx: TagPickerEntryOperationsDeps,
  item: {
    id: string;
    name: string;
    type: "tag" | "folder";
    folderId: string;
  },
) {
  cancelRename(ctx);
  ctx.setState({
    pendingDeleteItem: item,
    deletePendingItemState: "pristine",
    deletePendingItemError: null,
  });
}

export async function confirmPendingDeleteItem(
  ctx: TagPickerEntryOperationsDeps,
) {
  const item = ctx.getState().pendingDeleteItem;
  if (!item || ctx.getState().deletePendingItemState === "running") {
    return;
  }

  const signal = ctx.getSignal();
  const isSameAccount = trackAccount(() => ctx.deps.globalLogic.state);
  const { folderId } = item;
  await ctx.executeTask("deletePendingItem", () =>
    Effect.uninterruptible(
      (folderId != null
        ? removeMemberFromFolder(ctx, { memberId: item.id, folderId })
        : deleteItem(ctx, item.id, item.type)
      ).pipe(
        // The owner of the save has reported the original error.
        Effect.mapError(
          (error) =>
            new Error(getFailureMessage(item, error), { cause: error }),
        ),
        Effect.tapError((error) =>
          Effect.sync(() => {
            // The open dialog shows the failure.
            if (!signal.aborted || !isSameAccount()) return;
            showFailure(ctx, error.message);
          }),
        ),
        Effect.andThen(
          Effect.sync(() => {
            if (!signal.aborted) ctx.setState({ pendingDeleteItem: undefined });
          }),
        ),
      ),
    ),
  );
  if (!signal.aborted && ctx.getState().pendingDeleteItem == null) {
    focusSearch(ctx);
  }
}

const MEMBER_REMOVAL_MESSAGE = "Could not remove the item from favourites.";

function getFailureMessage(
  item: { type: "tag" | "folder"; folderId?: string },
  error: unknown,
): string {
  const failure =
    item.folderId != null
      ? MEMBER_REMOVAL_MESSAGE
      : `Could not delete the ${item.type}.`;
  return isFetchTransportError(error)
    ? `${failure} Connection failed. Try again.`
    : `${failure} Try again.`;
}

function showFailure(
  ctx: Pick<TagPickerEntryOperationsDeps, "getInputs">,
  message: string,
): void {
  ctx.getInputs().events.emitDetached({
    type: "showError",
    errorCategory: "red",
    message,
  });
}

export function showMemberRemovalError(
  ctx: Pick<TagPickerEntryOperationsDeps, "getInputs">,
): void {
  showFailure(ctx, MEMBER_REMOVAL_MESSAGE);
}

export function removeMemberFromFolder(
  ctx: TagPickerEntryOperationsDeps,
  params: {
    memberId: string;
    folderId: string;
  },
): Effect.Effect<void, unknown> {
  return ctx.saveInOrder(
    "persist",
    cacheRead(() =>
      ctx.deps.globalLogic.plugins.tags.removeFolderMember(params),
    ),
  );
}
