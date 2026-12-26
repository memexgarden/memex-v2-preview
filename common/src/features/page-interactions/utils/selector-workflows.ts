import { Effect } from "effect";
import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import { isGloballySharedUserSelector } from "@app/common/features/page-interactions/utils/is-globally-shared-user-selector";

export interface SelectorPersistence {
  upsertSelector(params: {
    selectorId: string;
    userId: string | null;
    metadata: Record<string, unknown>;
  }): Promise<void>;
  updateSelector(params: {
    selectorId: string;
    metadata: Record<string, unknown>;
    move: boolean;
    targetContentId?: string;
  }): Effect.Effect<void>;
  setUserSelectorColor(params: {
    userId: string;
    selectorId: string;
    color: number;
  }): Promise<void>;
  saveUserLibraryEntry(params: {
    userId: string;
    contentEntityId: string;
    userLibraryId?: string;
  }): Promise<void>;
  getLibraryEntryId(params: {
    userId: string;
    contentEntityId: string;
  }): Promise<string | null>;
  resolveContentEntityIdForUser(params: {
    userId: string;
    idOrContentId: string;
  }): Promise<string | undefined>;
  linkSharedSelector(params: {
    sourceContentId: string;
    targetContentId: string;
    relationshipType: "selector";
  }): Promise<void>;
}

function resolveTarget({
  selector,
  userId,
  persistence,
}: SelectorWorkflowParams) {
  return Effect.gen(function* () {
    if (!selector.target_id) return undefined;
    const id = yield* Effect.promise(() =>
      persistence.resolveContentEntityIdForUser({
        userId,
        idOrContentId: selector.target_id,
      }),
    );
    if (!id) {
      return yield* Effect.fail(
        new Error(
          `Selector target content entity not found for ${selector.target_id}`,
        ),
      );
    }
    return id;
  });
}

type SelectorWorkflowParams = {
  selector: SelectorEntity;
  userId: string;
  metadata: Record<string, unknown>;
  persistence: SelectorPersistence;
};

export function saveSelectorWorkflow(
  params: SelectorWorkflowParams,
): Effect.Effect<void, Error> {
  const { selector, userId, metadata, persistence } = params;
  return Effect.gen(function* () {
    const globallyShared = isGloballySharedUserSelector({
      type: "selector",
      metadata,
    });
    yield* Effect.promise(() =>
      persistence.upsertSelector({
        selectorId: selector.id,
        userId: globallyShared ? null : userId,
        metadata,
      }),
    );
    yield* Effect.promise(() =>
      persistence.saveUserLibraryEntry({
        userId,
        contentEntityId: selector.id,
        userLibraryId: globallyShared ? undefined : selector.id,
      }),
    );
    const targetContentId = yield* resolveTarget(params);
    if (globallyShared) {
      // Another reader may link this same passage to a different page.
      if (targetContentId) {
        yield* Effect.promise(() =>
          persistence.linkSharedSelector({
            sourceContentId: selector.id,
            targetContentId,
            relationshipType: "selector",
          }),
        );
      }
      return;
    }
    yield* persistence.updateSelector({
      selectorId: selector.id,
      metadata: {},
      move: true,
      targetContentId,
    });
  });
}

export function updateSelectorWorkflow(
  params: SelectorWorkflowParams & { changedFields?: readonly string[] },
): Effect.Effect<void, Error> {
  const { selector, userId, metadata, persistence } = params;
  return Effect.gen(function* () {
    // A shared selector (text or media range) belongs to everyone who
    // highlighted the same passage: its only per-person setting is the
    // colour, which lives on the person's own library row.
    if (isGloballySharedUserSelector({ type: "selector", metadata })) {
      if (params.changedFields && !params.changedFields.includes("color")) {
        const entry = yield* Effect.promise(() =>
          persistence.getLibraryEntryId({
            userId,
            contentEntityId: selector.id,
          }),
        );
        if (!entry) {
          return yield* Effect.fail(
            new Error(
              `Selector ${selector.id} is not in the library of user ${userId}`,
            ),
          );
        }
        return;
      }
      const color = (selector as { color?: unknown }).color;
      if (typeof color !== "number") {
        return yield* Effect.fail(
          new Error(
            `Shared selector ${selector.id} can only change its colour`,
          ),
        );
      }
      yield* Effect.promise(() =>
        persistence.setUserSelectorColor({
          userId,
          selectorId: selector.id,
          color,
        }),
      );
      return;
    }
    // Older callers send the cached screenshot, including any description
    // generated on the server. Only an explicit text edit owns that field.
    const { changedFields } = params;
    const patch = Object.fromEntries(
      Object.entries(metadata).filter(
        ([key]) =>
          key !== "selector_type" &&
          (changedFields
            ? changedFields.includes(key)
            : !(
                metadata.selector_type === "video_screenshot" && key === "text"
              )),
      ),
    );
    const move = changedFields?.includes("target_id") ?? true;
    const targetContentId = move ? yield* resolveTarget(params) : undefined;
    yield* persistence.updateSelector({
      selectorId: selector.id,
      metadata: patch,
      move,
      targetContentId,
    });
  });
}
