import { Effect } from "effect";
import type { SaveContentItemInput } from "@app/common/features/page-interactions/handlers/types";
import { isSaveContentUrlInput } from "../../core/utils/is-save-content-url-input";
import { attempt } from "../../core/utils/attempt";
import type { SaveContentInputInternal } from "../logic/types";
import { ContentEntityNotSavableError } from "./content-entity-not-savable-error";
import { isShownInSharedKeywordView } from "./is-shown-in-shared-keyword-view";
import { listSaveTargetIds } from "./list-save-target-ids";
import {
  isUuidString,
  type FunctionHandlerDeps,
} from "./save-content-entity-shared";

type SavePayload = SaveContentItemInput | SaveContentInputInternal;
type AccessCheck = {
  payload: SavePayload;
  deps: FunctionHandlerDeps;
  userId: string;
};

/**
 * Refuses a save that links to an item that the user cannot open. A missing
 * item gets the same answer, so the answer does not tell which IDs exist.
 */
export function assertSaveTargetsAreAccessible(params: {
  payload: SavePayload;
  deps: FunctionHandlerDeps;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { payload, deps } = params;
    const { userId } = deps;
    const targetIds = listSaveTargetIds(payload);
    // Only another backend service saves without a user.
    if (!userId || targetIds.length === 0) return;
    if (!targetIds.every(isUuidString)) {
      return yield* Effect.fail(new ContentEntityNotSavableError());
    }

    const accessibleIds = new Set(
      yield* deps.storage.pageInteractions.listAccessibleContentIds({
        userId,
        contentIds: targetIds,
      }),
    );
    const otherIds = targetIds.filter((id) => !accessibleIds.has(id));
    if (otherIds.length === 0) return;

    const check = { payload, deps, userId };
    const linkedIds = yield* listLinksOfStoredItem(check);
    const share = yield* loadNamedShare(check);
    for (const targetId of otherIds) {
      const isAccessible =
        linkedIds.has(targetId) ||
        (share != null &&
          (yield* deps.sharingAccessWorkflow.isContentIdWithinSharedLibraryEntryReadScope(
            { deps, ...share, requestedContentId: targetId },
          ))) ||
        (yield* deps.storage.sharing.getPublicAnnotationById(targetId)) !=
          null ||
        (yield* isHighlightOfSharePartner({
          ...check,
          highlightId: targetId,
        })) ||
        (yield* isShownInSharedKeywordView({
          deps,
          userId,
          contentEntityId: targetId,
        }));
      if (!isAccessible) {
        return yield* Effect.fail(new ContentEntityNotSavableError());
      }
    }
  });
}

/** The user can still edit an own note after the share of its page ended. */
function listLinksOfStoredItem({
  payload,
  deps,
  userId,
}: AccessCheck): Effect.Effect<Set<string>, unknown> {
  return Effect.gen(function* () {
    if (isSaveContentUrlInput(payload)) return new Set<string>();
    const { id } = payload.data;
    if (!isUuidString(id)) return new Set<string>();
    const { pageInteractions } = deps.storage;
    const stored = yield* attempt(() =>
      pageInteractions.getStoredContentEntity({ contentEntityId: id }),
    );
    return new Set(
      stored?.user_id === userId
        ? yield* pageInteractions.listLinkedContentIds(id)
        : [],
    );
  });
}

/** The share that the save names. The grant check before this one accepted it. */
function loadNamedShare({ payload, deps }: AccessCheck) {
  return Effect.gen(function* () {
    const { sharing } = deps.storage;
    const sharedResourceId = payload.sharedResourceId?.trim();
    if (!sharedResourceId) {
      const publicToken = payload.publicToken?.trim();
      const access = publicToken
        ? yield* deps.sharingAccessWorkflow.resolvePublicSharedAccessContextEffect(
            { deps, publicToken },
          )
        : null;
      return access?.resourceType === "library_entry"
        ? {
            rootContentEntityId: access.rootContentEntityId,
            rootContentType: access.contentType,
          }
        : null;
    }

    const resource = yield* sharing.getSharedResourceById(sharedResourceId);
    const root =
      resource?.resource_type === "library_entry" && resource.resource_id
        ? yield* sharing.getShareableContentEntityById({
            ownerUserId: resource.owner_user_id,
            contentEntityId: resource.resource_id,
          })
        : null;
    return root
      ? { rootContentEntityId: root.id, rootContentType: root.content_type }
      : null;
  });
}

/**
 * A shared page shows the highlights of its owner and of its writers, except a
 * highlight that only private notes quote.
 */
function isHighlightOfSharePartner({
  deps,
  userId,
  highlightId,
}: AccessCheck & { highlightId: string }): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const { pageInteractions } = deps.storage;
    const highlight = yield* attempt(() =>
      pageInteractions.getStoredContentEntity({ contentEntityId: highlightId }),
    );
    const authorId = highlight?.user_id;
    if (highlight?.type !== "selector" || !authorId) return false;

    const notes = (yield* pageInteractions.listNotesThatLinkTo(
      highlightId,
    )).filter((note) => note.user_id !== userId);
    if (notes.length > 0 && notes.every((note) => note.private)) return false;

    const pageIds = yield* pageInteractions.listAccessibleContentIds({
      userId,
      contentIds: yield* pageInteractions.listLinkedContentIds(highlightId),
    });
    const sharing = yield* attempt(() =>
      deps.sharingWorkflow.createLogic(deps),
    );
    for (const contentId of pageIds) {
      const { sources } = yield* sharing.listSharedNoteSourcesForContent({
        contentId,
      });
      const isPartner = sources.some(({ participants }) =>
        participants.some(
          ({ userId: partnerId, role }) =>
            partnerId === authorId && role !== "viewer",
        ),
      );
      if (isPartner) return true;
    }
    return false;
  });
}
