import type {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { TagsGlobalLogicPluginState } from "@/features/tag-picker/types";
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

export function applyTagToContentEntityCache(
  ctx: {
    deps: PluginDeps<
      "getGlobalState" | "setContentEntities" | "events" | "isActionAllowed"
    >;
    getState: () => TagsGlobalLogicPluginState;
    setState: (updates: Partial<TagsGlobalLogicPluginState>) => void;
  },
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

/**
 * Rule W: the save of a user's tag, its onboarding step and its failure report
 * run to the end after cleanup, so this function takes no signal.
 */
export async function persistTagForContentEntity(
  deps: PluginDeps<
    | "browserLocation"
    | "captureError"
    | "events"
    | "getContentIdForUrl"
    | "getGlobalState"
    | "isExtensionContextInvalid"
    | "pageInteractions"
    | "resolveTagOnboardingSubstep"
    | "withTabBlocking"
  >,
  params: { contentId: string; tagId: string; name?: string },
): Promise<void> {
  try {
    return await deps.withTabBlocking(async () => {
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

      await deps.pageInteractions.addTagRelationship({
        contentEntityId: savedId ?? resolvedCanonicalId,
        tagId: params.tagId,
        name: params.name,
        url: targetUrl,
        externalId: targetExternalId,
        savedId,
        contentType: contentEntity?.type,
        startSaveIfMissing:
          contentEntity?.unsaved === true || isCurrentContentEntityTarget,
      });
      const onboardingSubstepId = deps.resolveTagOnboardingSubstep(
        deps.browserLocation.getCurrentUrl(),
      );
      if (onboardingSubstepId) {
        deps.events.emitDetached({
          type: "onboarding_completeSubsteps",
          substepIds: [onboardingSubstepId],
        });
      }
    });
  } catch (error) {
    if (!deps.isExtensionContextInvalid()) {
      deps.captureError?.(error, "tags-plugin:persist-assignment", "red");
      deps.events.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: "Error adding tag: " + (error as Error).message,
      });
    }
    throw error;
  }
}

/**
 * Rule W: the removal of a user's tag and its failure report run to the end
 * after cleanup, so this function takes no signal.
 */
export async function persistTagRemovalForContentEntity(
  deps: PluginDeps<
    | "captureError"
    | "events"
    | "getGlobalState"
    | "isExtensionContextInvalid"
    | "pageInteractions"
    | "withTabBlocking"
  >,
  params: { contentId: string; tagId: string },
): Promise<void> {
  try {
    return await deps.withTabBlocking(async () => {
      const targetContentId = params.contentId;

      if (!targetContentId) {
        throw new Error("No content ID provided for tag removal");
      }

      const { resolvedCanonicalId } = resolveContentEntityTarget(
        deps,
        targetContentId,
      );
      await deps.pageInteractions.removeTagFromContentEntity({
        contentId: resolvedCanonicalId,
        tagId: params.tagId,
      });
    });
  } catch (error) {
    if (!deps.isExtensionContextInvalid()) {
      deps.captureError?.(error, "tags-plugin:persist-removal", "red");
      deps.events.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: "Error removing tag: " + (error as Error).message,
      });
    }
    throw error;
  }
}

/** Where the tag is in the entity's tag list, or -1. */
export function getContentEntityTagIndex(
  deps: PluginDeps<"getGlobalState">,
  params: { contentId: string; tagId: string },
): number {
  const { contentEntity } = resolveContentEntityTarget(deps, params.contentId);
  return contentEntity?.tag_ids?.indexOf(params.tagId) ?? -1;
}

/** Puts a tag whose removal failed back at its old place, unless the entity has it again. */
export function restoreTagInContentEntityCache(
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
