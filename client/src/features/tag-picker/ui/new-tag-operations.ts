import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { isAccountChangedError } from "@/features/core/utils/require-current-account";
import type { TagsGlobalLogicPluginDependencies } from "./tags-global-plugin-types";

/**
 * Saves a new tag or folder and its place in a folder, and gives its ID. A tag
 * whose name the account has already keeps its stored ID.
 *
 * Rule W: these are parts of one user write. When cleanup starts after the tag
 * is created, the tag still goes to its folder, so there is no signal.
 */
export function saveNewTagOrFolder(
  deps: {
    createTag(tag: {
      id: string;
      tagName: string;
    }): Effect.Effect<{ tagId: string }, unknown>;
    folders: Pick<
      TagsGlobalLogicPluginDependencies["folders"],
      "createFolder" | "reorderFolderChild"
    >;
  },
  params: {
    id: string;
    name: string;
    type: "tag" | "folder";
    /** The folder that gets the item. A tag can be without one. */
    folderId: string | undefined;
    position: number;
  },
): Effect.Effect<string, unknown> {
  const { id, name, type, folderId, position } = params;
  return Effect.gen(function* () {
    if (type === "folder") {
      yield* cacheRead(() =>
        deps.folders.createFolder(name, folderId, id, position),
      );
      return id;
    }
    const { tagId } = yield* deps.createTag({ id, tagName: name });
    if (folderId) {
      yield* cacheRead(() =>
        deps.folders.reorderFolderChild({
          sourceLocationId: undefined,
          targetLocationId: folderId,
          reorderedEntity: { id: tagId, type: "tag", newOrder: position },
        }),
      );
    }
    return tagId;
  });
}

export type TagSave<A> = (expectedUserId: string | undefined) => Promise<A>;

/**
 * Saves a tag for the account that is shown now. The tag requests have no
 * report of their own. The folder changes have one.
 *
 * Rule W: the report of a failed user write is due also after cleanup.
 */
export function saveTagOfAccount<A>(
  deps: Pick<
    TagsGlobalLogicPluginDependencies,
    "captureError" | "getGlobalState"
  >,
  { context, save }: { context: string; save: TagSave<A> },
): Effect.Effect<A, unknown> {
  const userId = deps.getGlobalState().user?.id;
  return cacheRead(() => save(userId)).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (!isAccountChangedError(error))
          deps.captureError?.(error, context, "red");
      }),
    ),
  );
}
