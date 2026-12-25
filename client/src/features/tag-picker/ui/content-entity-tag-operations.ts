import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { cacheRead } from "@/features/core/utils/cache-read";
import { isAccountChangedError } from "@/features/core/utils/require-current-account";
import type {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { TagsGlobalLogicPluginState } from "@/features/tag-picker/types";
import { normalizeTagId } from "../utils/tag-library-updates";
import { trackAccount } from "@/features/core/utils/track-account";
import type { TagsGlobalLogicPluginDependencies } from "./tags-global-plugin-types";

type PluginDeps<Key extends keyof TagsGlobalLogicPluginDependencies> = Pick<
  TagsGlobalLogicPluginDependencies,
  Key
>;

function resolveContentEntityByAnyId(
  deps: PluginDeps<"getGlobalState">,
  id: string,
): ContentEntity | null {
  const contentEntities = deps.getGlobalState().contentEntities;
  return contentEntities[id] ?? null;
}

function resolveTagSelectionTargetEntity(
  deps: PluginDeps<"getGlobalState">,
  targetContentId: string,
): ContentEntity | null {
  const resolvedEntity = resolveContentEntityByAnyId(deps, targetContentId);
  if (resolvedEntity != null) {
    return resolvedEntity;
  }

  const globalState = deps.getGlobalState();
  if (globalState.currentContentEntity === targetContentId) {
    return globalState.contentEntities[targetContentId] ?? null;
  }

  return null;
}

function isTagSelectionAllowed(
  deps: PluginDeps<"getGlobalState" | "isActionAllowed">,
  targetContentId: string,
): boolean {
  const targetContentEntity = resolveTagSelectionTargetEntity(
    deps,
    targetContentId,
  );
  if (targetContentEntity?.unsaved !== true) {
    return true;
  }

  return deps.isActionAllowed({
    showPricingModal: true,
  });
}

function resolveContentEntityTarget(
  deps: PluginDeps<"getGlobalState">,
  targetContentId: string,
) {
  const contentEntity = resolveContentEntityByAnyId(deps, targetContentId);
  const resolvedCanonicalId = contentEntity?.id ?? targetContentId;

  return {
    contentEntity,
    resolvedCanonicalId,
  };
}

function updateCachedContentEntityTags(
  deps: PluginDeps<"getGlobalState" | "setContentEntities" | "events">,
  params: {
    resolvedCanonicalId: string;
    contentEntity: ContentEntity | null;
    nextTagIds: string[];
    emitCurrentContentEntityUpdated?: boolean;
  },
): void {
  const updatedContentEntities = {
    ...deps.getGlobalState().contentEntities,
  };

  const updatedEntity =
    params.contentEntity == null
      ? ({
          id: params.resolvedCanonicalId,
          tag_ids: params.nextTagIds,
        } as ContentEntity)
      : ({
          ...params.contentEntity,
          tag_ids: params.nextTagIds,
        } as ContentEntity);

  updatedContentEntities[params.resolvedCanonicalId] = updatedEntity;

  deps.setContentEntities(updatedContentEntities);

  if (
    params.emitCurrentContentEntityUpdated &&
    deps.getGlobalState().currentContentEntity === params.resolvedCanonicalId
  ) {
    deps.events.emitDetached({
      type: "__deprecated_currentContentEntityUpdated",
    });
  }
}

interface TagCacheContext<Deps> {
  deps: Deps;
  getState: () => TagsGlobalLogicPluginState;
  setState: (updates: Partial<TagsGlobalLogicPluginState>) => void;
}

export function applyTagToContentEntityCache(
  ctx: TagCacheContext<
    PluginDeps<
      "getGlobalState" | "setContentEntities" | "events" | "isActionAllowed"
    >
  >,
  params: { contentId: string; tagId: string; tagEntity?: TagEntity },
): { didChange: boolean; allowed: boolean } {
  if (!isTagSelectionAllowed(ctx.deps, params.contentId)) {
    return { didChange: false, allowed: false };
  }

  const targetContentId = params.contentId;
  if (!targetContentId) {
    throw new Error("No content ID provided for tag selection");
  }

  const { contentEntity, resolvedCanonicalId } = resolveContentEntityTarget(
    ctx.deps,
    targetContentId,
  );
  const currentPageTagIds = contentEntity?.tag_ids ?? [];
  if (currentPageTagIds.includes(params.tagId)) {
    return { didChange: false, allowed: true };
  }

  updateCachedContentEntityTags(ctx.deps, {
    resolvedCanonicalId,
    contentEntity,
    nextTagIds: [params.tagId, ...currentPageTagIds],
  });

  const { tagEntities } = ctx.getState();
  if (params.tagEntity && !tagEntities[params.tagId]) {
    ctx.setState({
      tagEntities: { ...tagEntities, [params.tagId]: params.tagEntity },
    });
  }

  return { didChange: true, allowed: true };
}

export function removeTagFromContentEntityCache(
  deps: PluginDeps<"getGlobalState" | "setContentEntities" | "events">,
  params: {
    contentId: string;
    tagId: string;
    emitCurrentContentEntityUpdated?: boolean;
  },
): boolean {
  const targetContentId = params.contentId;
  if (!targetContentId) {
    throw new Error("No content ID provided for tag removal");
  }

  const { contentEntity, resolvedCanonicalId } = resolveContentEntityTarget(
    deps,
    targetContentId,
  );
  const currentPageTagIds = contentEntity?.tag_ids ?? [];
  if (!currentPageTagIds.includes(params.tagId)) {
    return false;
  }

  updateCachedContentEntityTags(deps, {
    resolvedCanonicalId,
    contentEntity,
    nextTagIds: currentPageTagIds.filter((id) => id !== params.tagId),
    emitCurrentContentEntityUpdated: params.emitCurrentContentEntityUpdated,
  });

  return true;
}

type TagWriteDeps = PluginDeps<
  | "captureError"
  | "events"
  | "getGlobalState"
  | "isExtensionContextInvalid"
  | "withTabBlocking"
>;

function showTagError(
  deps: PluginDeps<"events">,
  message: string,
  error: unknown,
): void {
  deps.events.emitDetached({
    type: "showError",
    errorCategory: "red",
    message: message + (error as Error).message,
  });
}

/**
 * Rule W: the change of a user's tag and its failure report run to the end
 * after cleanup, so there is no signal. Another account sees no failure of it.
 */
function saveTagChange<Saved>(
  deps: TagWriteDeps,
  params: {
    write: (expectedUserId: string | undefined) => Promise<Saved>;
    onSaved?: (saved: Saved) => void;
    context: string;
    failureMessage: string;
  },
): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.suspend(() => {
      const isSameAccount = trackAccount(deps.getGlobalState);
      const userId = deps.getGlobalState().user?.id;
      return cacheRead(() =>
        deps.withTabBlocking(async () => params.write(userId)),
      ).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (deps.isExtensionContextInvalid()) return;
            if (!isAccountChangedError(error))
              deps.captureError?.(error, params.context, "red");
            if (!isSameAccount()) return;
            showTagError(deps, params.failureMessage, error);
          }),
        ),
        Effect.andThen((saved) =>
          Effect.sync(() => {
            if (isSameAccount()) params.onSaved?.(saved);
          }),
        ),
      );
    }),
  );
}

type TagAddDeps = TagWriteDeps &
  PluginDeps<
    | "browserLocation"
    | "getContentIdForUrl"
    | "pageInteractions"
    | "resolveTagOnboardingSubstep"
  >;

function saveTag(
  deps: TagAddDeps,
  params: {
    contentId: string;
    tagId: string;
    name?: string;
    /** The account has the name already, with this ID. */
    onOtherTagStored?: (storedTagId: string) => void;
  },
): Effect.Effect<void, unknown> {
  return saveTagChange(deps, {
    context: "tags-plugin:persist-assignment",
    failureMessage: "Error adding tag: ",
    write: (expectedUserId) => {
      const targetContentId = params.contentId;

      if (!targetContentId) {
        throw new Error("No content ID provided for tag selection");
      }

      const { contentEntity, resolvedCanonicalId } = resolveContentEntityTarget(
        deps,
        targetContentId,
      );
      const isCurrentContentEntityTarget =
        deps.getGlobalState().currentContentEntity === targetContentId ||
        deps.getGlobalState().currentContentEntity === contentEntity?.id;
      const targetUrl =
        typeof contentEntity?.url === "string"
          ? contentEntity.url
          : isCurrentContentEntityTarget
            ? deps.browserLocation.getCurrentUrl()
            : undefined;
      const targetExternalId =
        typeof contentEntity?.external_id === "string"
          ? contentEntity.external_id
          : targetUrl
            ? deps.getContentIdForUrl(targetUrl)
            : undefined;
      const savedId = contentEntity?.id;

      return deps.pageInteractions.addTagRelationship({
        contentEntityId: savedId ?? resolvedCanonicalId,
        tagId: params.tagId,
        name: params.name,
        url: targetUrl,
        externalId: targetExternalId,
        savedId,
        contentType: contentEntity?.type,
        startSaveIfMissing:
          contentEntity?.unsaved === true || isCurrentContentEntityTarget,
        expectedUserId,
      });
    },
    onSaved: (saved) => {
      if (saved && saved.tagId !== params.tagId)
        params.onOtherTagStored?.(saved.tagId);
      const onboardingSubstepId = deps.resolveTagOnboardingSubstep(
        deps.browserLocation.getCurrentUrl(),
      );
      if (onboardingSubstepId) {
        deps.events.emitDetached({
          type: "onboarding_completeSubsteps",
          substepIds: [onboardingSubstepId],
        });
      }
    },
  });
}

export function persistTagForContentEntity(
  deps: TagAddDeps,
  params: { contentId: string; tagId: string; name?: string },
): Promise<void> {
  return runBoundaryEffect(saveTag(deps, params));
}

function replaceShownTag(
  ctx: TagCacheContext<
    PluginDeps<
      "getGlobalState" | "setContentEntities" | "events" | "isActionAllowed"
    >
  >,
  params: { contentId: string; tagId: string; storedTagId: string },
): void {
  const { contentId, tagId, storedTagId } = params;
  const { [tagId]: shown, ...tagEntities } = ctx.getState().tagEntities;
  if (shown && !tagEntities[storedTagId])
    tagEntities[storedTagId] = { ...shown, id: storedTagId };
  ctx.setState({ tagEntities });
  removeTagFromContentEntityCache(ctx.deps, { contentId, tagId });
  applyTagToContentEntityCache(ctx, { contentId, tagId: storedTagId });
}

/** Shows a tag on the entity and saves it. A failed save takes the tag away again. */
export function addTagForContentEntity(
  ctx: TagCacheContext<
    TagAddDeps & PluginDeps<"isActionAllowed" | "setContentEntities">
  >,
  params: { contentId: string; tagId?: string; name?: string },
): Promise<void> {
  const { deps } = ctx;
  const { contentId, name } = params;
  return runBoundaryEffect(
    Effect.gen(function* () {
      const tagId = normalizeTagId(params.tagId) ?? (name && generateUUID());
      const shown = yield* Effect.try({
        try: () => {
          if (!tagId) {
            throw new Error("No tagId or name provided");
          }
          return applyTagToContentEntityCache(ctx, {
            contentId,
            tagId,
            tagEntity:
              name && !ctx.getState().tagEntities[tagId]
                ? {
                    id: tagId,
                    name,
                    created_at: Date.now(),
                    updated_at: Date.now(),
                  }
                : undefined,
          });
        },
        catch: (error) => error,
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => showTagError(deps, "Error adding tag: ", error)),
        ),
      );
      if (!tagId || !shown.allowed || !shown.didChange) return;

      const isSameAccount = trackAccount(deps.getGlobalState);
      yield* saveTag(deps, {
        contentId,
        tagId,
        name,
        onOtherTagStored: (storedTagId) =>
          replaceShownTag(ctx, { contentId, tagId, storedTagId }),
      }).pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            if (!isSameAccount()) return;
            removeTagFromContentEntityCache(deps, {
              contentId,
              tagId,
              emitCurrentContentEntityUpdated: true,
            });
          }),
        ),
      );
    }).pipe(Effect.ignore),
  );
}

type TagRemovalDeps = TagWriteDeps & PluginDeps<"pageInteractions">;

function saveTagRemoval(
  deps: TagRemovalDeps,
  params: { contentId: string; tagId: string },
): Effect.Effect<void, unknown> {
  return saveTagChange(deps, {
    context: "tags-plugin:persist-removal",
    failureMessage: "Error removing tag: ",
    write: (expectedUserId) => {
      const targetContentId = params.contentId;

      if (!targetContentId) {
        throw new Error("No content ID provided for tag removal");
      }

      const { resolvedCanonicalId } = resolveContentEntityTarget(
        deps,
        targetContentId,
      );
      return deps.pageInteractions.removeTagFromContentEntity({
        contentId: resolvedCanonicalId,
        tagId: params.tagId,
        expectedUserId,
      });
    },
  });
}

export function persistTagRemovalForContentEntity(
  deps: TagRemovalDeps,
  params: { contentId: string; tagId: string },
): Promise<void> {
  return runBoundaryEffect(saveTagRemoval(deps, params));
}

/** Takes a tag off the entity and saves that. A failed save puts the tag back at its old place. */
export function removeTagForContentEntity(
  deps: TagRemovalDeps & PluginDeps<"setContentEntities">,
  params: { contentId: string; tagId: string },
): Promise<void> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const tagIndex = getContentEntityTagIndex(deps, params);
      const didChange = yield* Effect.try({
        try: () =>
          removeTagFromContentEntityCache(deps, {
            ...params,
            emitCurrentContentEntityUpdated: true,
          }),
        catch: (error) => error,
      });
      if (!didChange) return;
      const isSameAccount = trackAccount(deps.getGlobalState);
      yield* saveTagRemoval(deps, params).pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            if (isSameAccount())
              restoreTagInContentEntityCache(deps, { ...params, tagIndex });
          }),
        ),
      );
    }),
  );
}

/** Where the tag is in the entity's tag list, or -1. */
function getContentEntityTagIndex(
  deps: PluginDeps<"getGlobalState">,
  params: { contentId: string; tagId: string },
): number {
  const { contentEntity } = resolveContentEntityTarget(deps, params.contentId);
  return contentEntity?.tag_ids?.indexOf(params.tagId) ?? -1;
}

/** Puts a tag whose removal failed back at its old place, unless the entity has it again. */
function restoreTagInContentEntityCache(
  deps: PluginDeps<"getGlobalState" | "setContentEntities" | "events">,
  params: { contentId: string; tagId: string; tagIndex: number },
): void {
  const { contentEntity, resolvedCanonicalId } = resolveContentEntityTarget(
    deps,
    params.contentId,
  );
  const currentTagIds = contentEntity?.tag_ids ?? [];
  if (!currentTagIds.includes(params.tagId)) {
    updateCachedContentEntityTags(deps, {
      resolvedCanonicalId,
      contentEntity,
      nextTagIds: [
        ...currentTagIds.slice(0, params.tagIndex),
        params.tagId,
        ...currentTagIds.slice(params.tagIndex),
      ],
      emitCurrentContentEntityUpdated: true,
    });
  }
}
