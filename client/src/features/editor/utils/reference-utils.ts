import type {
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { getContentEntityUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import type { BaseGlobalUILogicType } from "@/features/core/live/ui/types";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { getPublicImageUrl } from "@app/common/features/image-support/utils/image-url";
import {
  createContentEntityResolverFromState,
  type MemexContentEntityResolver,
} from "@/features/core/utils/content-entity-resolver";
import {
  resolveContentReference,
  resolveNamedReference,
} from "./content-reference";
import { getCanonicalEntityId } from "./reference-entity-ids";
import type {
  ReferenceDisplayData,
  ReferenceRuntime,
} from "./reference-runtime-types";
import type { MemexReferenceStorageAttrs } from "./reference-storage";
import { resolveSelectorReference } from "./selector-reference";

export const buildReferenceRuntime = (
  attrs: MemexReferenceStorageAttrs,
  editorRole: "user" | "assistant",
  globalLogic: BaseGlobalUILogicType,
  runtimeConfig: ImageUrlRuntimeConfig,
  referenceResolutionState: "loading" | "settled" = "settled",
  assetUserId?: string,
  contentEntityResolver?: MemexContentEntityResolver,
) =>
  buildReferenceRuntimeFromDisplayData({
    attrs,
    editorRole,
    runtimeConfig,
    referenceResolutionState,
    userId: assetUserId ?? globalLogic.state.user?.id,
    resolver:
      contentEntityResolver ??
      createContentEntityResolverFromState(() => globalLogic.state),
    readTag: (id) => globalLogic.plugins.tags.state.tagEntities[id],
    readView: (id) =>
      globalLogic.plugins.views.state?.views?.find((view) => view.id === id),
    readHighlightColors: () =>
      globalLogic.plugins.settings.state.settings?.highlightColors,
  });

export const buildReferenceRuntimeFromDisplayData = ({
  attrs,
  editorRole,
  runtimeConfig,
  referenceResolutionState,
  userId,
  resolver,
  readTag,
  readView,
  readHighlightColors,
}: ReferenceDisplayData): {
  nodeName: ReferenceRuntime["nodeName"];
  attrs: Record<string, unknown>;
  renderType: ReferenceRuntime["renderType"];
  referenceType: ReferenceRuntime["referenceType"];
} => {
  let data: Record<string, unknown> | null = null;
  let referenceType: ReferenceRuntime["referenceType"] | null = null;

  const { contentId, tagId } = attrs;
  const searchChunkContext = attrs.searchChunkContext;

  let contentIdToUse: string | undefined;
  let content: ContentEntity | null = null;
  const resolveEntityByAnyId = (id?: string): ContentEntity | null =>
    resolver.resolveContentEntityByAnyId(id);

  const namedReference = contentId
    ? resolveNamedReference({ contentId, readTag, readView })
    : null;
  if (namedReference) {
    ({ data, referenceType, contentIdToUse, content } = namedReference);
  } else {
    const entity = resolveEntityByAnyId(contentId);
    if (entity?.type === "selector") {
      ({ data, referenceType, contentIdToUse, content } =
        resolveSelectorReference({
          selector: entity as SelectorEntity,
          runtimeConfig,
          userId,
          resolveEntityByAnyId,
          readHighlightColors,
        }));
    }
  }

  if (referenceType === null && tagId) {
    const tag = readTag(tagId);
    if (tag) {
      data = {
        title: tag.name,
        tagId: tagId,
      };
      if (contentId) {
        content = resolveEntityByAnyId(contentId);
        contentIdToUse = getCanonicalEntityId(content, contentId) ?? contentId;
      }
      referenceType = "tag";
    }
  } else if (referenceType === null && contentId) {
    ({ data, referenceType, contentIdToUse, content } = resolveContentReference(
      {
        contentId,
        attrs,
        runtimeConfig,
        userId,
        resolver,
        resolveEntityByAnyId,
      },
    ));
  }

  const resolvedUrl =
    content == null
      ? undefined
      : getContentEntityUrl(content, runtimeConfig, {
          userId,
          getPublicImageUrl,
          getParentEntity: (id) => resolveEntityByAnyId(id) ?? undefined,
        });

  data = {
    url: resolvedUrl ?? (content as unknown as { url?: string })?.url,
    contentId: contentIdToUse,
    tagId: tagId,
    searchChunkContext,
    referenceType: referenceType,
    ...data,
  };

  const isUnresolvedReference = !referenceType;
  const isPendingReferenceResolution = referenceResolutionState === "loading";
  if (!referenceType) {
    referenceType = "page";
    data = {
      ...data,
      title: (data as { title?: string | null }).title ?? "Saved content",
    };
  }

  let nodeName: ReferenceRuntime["nodeName"];
  let renderType: ReferenceRuntime["renderType"];
  switch (referenceType) {
    case "annotation":
    case "youtube-range-selector":
    case "video_transcript":
    case "transcript-segment":
    case "youtube-segment":
    case "text-selector":
      nodeName =
        editorRole === "assistant"
          ? "memex-inline-reference"
          : "memex-block-reference";
      renderType = editorRole === "assistant" ? "small" : "big";
      break;
    case "youtube-screenshot":
      nodeName = "memex-block-reference";
      renderType = "big";
      break;
    case "image":
      nodeName = "memex-block-reference";
      renderType = "big";
      break;
    case "drawing":
      nodeName = "memex-inline-reference";
      renderType = "small";
      break;
    case "tag":
      nodeName = "memex-inline-reference";
      renderType = "small";
      break;
    case "page":
    case "page-segment":
    case "reddit":
    case "linkedin":
    case "twitter":
    case "youtube":
    case "view":
    default:
      nodeName =
        editorRole === "assistant"
          ? "memex-inline-reference"
          : "memex-block-reference";
      renderType = editorRole === "assistant" ? "small" : "big";
      break;
  }

  return {
    nodeName,
    renderType,
    referenceType,
    attrs: {
      ...data,
      contentId: (data as { contentId?: string | null })?.contentId,
      selectorId: (data as { selectorId?: string | null })?.selectorId,
      tagId: (data as { tagId?: string | null })?.tagId,
      searchChunkContext: (data as { searchChunkContext?: string | null })
        ?.searchChunkContext,
      isLoading: isPendingReferenceResolution || isUnresolvedReference,
      isError:
        isUnresolvedReference &&
        referenceResolutionState === "settled" &&
        !isPendingReferenceResolution,
      renderType,
      referenceType,
    },
  };
};
