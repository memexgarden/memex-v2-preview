import type { Content, JSONContent } from "@tiptap/react";
import type {
  ContentEntity,
  ImageContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { BaseGlobalUILogicType } from "@/features/core/live/ui/types";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { getPublicImageUrl } from "@app/common/features/image-support/utils/image-url";
import type { MemexContentEntityResolver } from "@/features/core/utils/content-entity-resolver";
import { buildReferenceRuntime } from "./reference-utils";
import { getCanonicalEntityId } from "./reference-entity-ids";
import { toStorageReference } from "./reference-storage";

export const convertStorageContentToRuntime = (
  content: Content,
  editorRole: "user" | "assistant",
  globalLogic: BaseGlobalUILogicType,
  runtimeConfig: ImageUrlRuntimeConfig,
  referenceResolutionState: "loading" | "settled" = "settled",
  assetUserId?: string,
  contentEntityResolver?: MemexContentEntityResolver,
): Content => {
  if (!content || typeof content !== "object") {
    return content;
  }
  const transformNode = (
    node: JSONContent,
    parentType?: string,
  ): JSONContent => {
    if (!node || typeof node !== "object") return node;

    let nextNode: JSONContent = { ...node };

    const isLegacyMinimalRuntimeReference =
      (node.type === "memex-inline-reference" ||
        node.type === "memex-block-reference") &&
      typeof node.attrs?.referenceType !== "string";

    if (node.type === "memex-reference" || isLegacyMinimalRuntimeReference) {
      const runtime = buildReferenceRuntime(
        toStorageReference(
          node.attrs as Record<string, ContentEntity["id"] | TagEntity["id"]>,
        ),
        editorRole,
        globalLogic,
        runtimeConfig,
        referenceResolutionState,
        assetUserId,
        contentEntityResolver,
      );
      const isInline = parentType === "paragraph" || parentType === "heading";
      nextNode = {
        ...node,
        type: isInline ? "memex-inline-reference" : runtime.nodeName,
        attrs: isInline
          ? { ...runtime.attrs, renderType: "small" }
          : runtime.attrs,
      };
    }

    if (node.type === "image" && node.attrs?.contentId) {
      const contentId = node.attrs.contentId;
      const cachedEntity = contentEntityResolver
        ? contentEntityResolver.resolveContentEntityByAnyId<ImageContentEntity>(
            contentId,
          )
        : (globalLogic.state.contentEntities[contentId] as ImageContentEntity);
      const canonicalImageId =
        getCanonicalEntityId(cachedEntity, contentId) ?? contentId;
      const userId = assetUserId ?? globalLogic.state.user?.id;

      let imageUrl = "";
      if (cachedEntity?.source_url?.startsWith("data:")) {
        imageUrl = cachedEntity.source_url;
      } else if (userId) {
        imageUrl = getPublicImageUrl(
          {
            userId,
            imageId: canonicalImageId,
          },
          runtimeConfig,
        );
      }

      if (!imageUrl && node.attrs.src?.startsWith("data:")) {
        imageUrl = node.attrs.src;
      }

      nextNode = {
        ...node,
        attrs: {
          ...node.attrs,
          src: imageUrl,
        },
      };
    }

    if (nextNode.content?.length) {
      nextNode = {
        ...nextNode,
        content: nextNode.content.map((child) =>
          transformNode(child, nextNode.type),
        ),
      };
    }

    if (parentType === "doc" && nextNode.type === "memex-inline-reference") {
      return {
        type: "paragraph",
        content: [nextNode],
      };
    }

    return nextNode;
  };

  if (content && typeof content === "object") {
    return transformNode(content as JSONContent);
  }

  return content;
};
