import {
  detectContentType,
  getContentIdForUrl,
} from "@app/common/features/core/utils/content/content-entity-utils";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import {
  hasAnnotationImages,
  prepareAnnotationImageHtml,
  replaceAnnotationImageNodes,
} from "./annotation-images";
import type { MemexV1AnnotationImage } from "./contracts";
import {
  isSharedContentType,
  mapExternalAnnotationContentIdDeterministic,
  mapExternalSelectorContentIdDeterministic,
  mapPdfContentIdDeterministic,
  mapSharedContentIdDeterministic,
  mapUserLibraryIdDeterministic,
  mapUserOwnedContentIdDeterministic,
  normalizePdfFingerprint,
} from "@app/common/features/core/utils/content/content-id-policy";

import {
  MEMEX_V1_FIREBASE_PROJECT_ID,
  type MemexV1Document,
  type MemexV1ProjectedAnnotation,
  type MemexV1ProjectedContent,
  type MemexV1ProjectedTag,
  type MemexV1Projection,
  type MemexV1SourceSnapshot,
} from "./contracts";
import {
  buildTextSelectorMetadata,
  memexReferenceDocument,
  parseSelector,
  semanticText,
  tiptapHtmlDocument,
} from "./annotation-content";
import { selectContentUrl } from "./content-url-selection";
import { sourceTimestamp } from "./projection-timestamp";
import { entityDocuments, stringValue } from "./source-document-values";

function increment(target: Record<string, number>, key: string): void {
  target[key] = (target[key] ?? 0) + 1;
}

async function projectContent(params: {
  destinationUserId: string;
  metadata: MemexV1Document;
  locators: readonly MemexV1Document[];
}): Promise<MemexV1ProjectedContent | null> {
  const selected = selectContentUrl(params.metadata, params.locators);
  if (!selected) return null;

  const url = selected.url;
  let sourceContentType = detectContentType(url);
  if (selected.locator?.data.format === "pdf") sourceContentType = "pdf";
  const contentType = sourceContentType;
  let externalId = getContentIdForUrl(url);
  let contentId: string;
  if (contentType === "pdf") {
    const fingerprint = stringValue(selected.locator?.data.fingerprint);
    if (!fingerprint) return null;
    externalId = normalizePdfFingerprint(fingerprint);
    contentId = await mapPdfContentIdDeterministic({
      fingerprint: externalId,
    });
  } else if (isSharedContentType(contentType)) {
    contentId = await mapSharedContentIdDeterministic({
      type: contentType,
      externalId,
    });
  } else if (contentType === "web" || contentType === "substack") {
    contentId = await mapUserOwnedContentIdDeterministic({
      userId: params.destinationUserId,
      type: contentType,
      externalId,
    });
  } else {
    contentId = await mapExternalAnnotationContentIdDeterministic({
      externalId: `memex-v1:${params.destinationUserId}:content:${params.metadata.id}`,
    });
  }
  const libraryId =
    isSharedContentType(contentType) || contentType === "pdf"
      ? await mapUserLibraryIdDeterministic({
          userId: params.destinationUserId,
          contentId,
        })
      : contentId;
  const sourceCreatedAt = sourceTimestamp(
    params.metadata.data.createdWhen,
    params.metadata.createTime,
  );
  const sourceUpdatedAt = sourceTimestamp(
    params.metadata.data.updatedWhen,
    params.metadata.updateTime ?? params.metadata.createTime,
  );
  return {
    sourceId: params.metadata.id,
    sourcePath: params.metadata.path,
    sourceCreatedAt,
    sourceUpdatedAt,
    url,
    normalizedUrl: normalizeUrl(url),
    sourceContentType,
    contentType,
    externalId,
    contentId,
    libraryId,
    title: stringValue(params.metadata.data.title),
    description: stringValue(params.metadata.data.description),
    imageUrl: stringValue(params.metadata.data.previewImageUrl),
    pdfSourceUploadId: selected.pdfSourceUploadId,
  };
}

export async function projectMemexV1Snapshot(params: {
  snapshot: MemexV1SourceSnapshot;
  destinationUserId: string;
}): Promise<MemexV1Projection> {
  if (params.snapshot.projectId !== MEMEX_V1_FIREBASE_PROJECT_ID) {
    throw new Error("Refusing to project a non-V1 Firebase snapshot");
  }
  const skipped: Record<string, number> = {};
  const metadataDocs = entityDocuments(
    params.snapshot.documentsByCollection.personalContentMetadata,
  );
  const locatorDocs = entityDocuments(
    params.snapshot.documentsByCollection.personalContentLocator,
  );
  const locatorsByMetadataId = new Map<string, MemexV1Document[]>();
  for (const locator of locatorDocs) {
    const metadataId = stringValue(locator.data.personalContentMetadata);
    if (!metadataId) continue;
    const locators = locatorsByMetadataId.get(metadataId) ?? [];
    locators.push(locator);
    locatorsByMetadataId.set(metadataId, locators);
  }
  const content = (
    await Promise.all(
      metadataDocs.map((metadata) =>
        projectContent({
          destinationUserId: params.destinationUserId,
          metadata,
          locators: locatorsByMetadataId.get(metadata.id) ?? [],
        }),
      ),
    )
  ).filter((item): item is MemexV1ProjectedContent => {
    if (!item) increment(skipped, "content_without_usable_locator");
    return item != null;
  });
  const contentBySourceId = new Map(
    content.map((item) => [item.sourceId, item]),
  );

  const tagDocs = entityDocuments(
    params.snapshot.documentsByCollection.personalTag,
  );
  const listDocs = entityDocuments(
    params.snapshot.documentsByCollection.personalList,
  );
  const tags: MemexV1ProjectedTag[] = [];
  const tagBySourceId = new Map<string, MemexV1ProjectedTag>();
  for (const [kind, documents] of [
    ["tag", tagDocs],
    ["list", listDocs],
  ] as const) {
    for (const document of documents) {
      const name = stringValue(document.data.name);
      if (!name) {
        increment(skipped, `${kind}_without_name`);
        continue;
      }
      const tag: MemexV1ProjectedTag = {
        sourceId: document.id,
        id: await mapExternalAnnotationContentIdDeterministic({
          externalId: `memex-v1:${params.destinationUserId}:${kind}:${document.id}`,
        }),
        name,
        kind,
        createdAt: sourceTimestamp(
          document.data.createdWhen,
          document.createTime,
        ),
        updatedAt: sourceTimestamp(
          document.data.updatedWhen,
          document.updateTime ?? document.createTime,
        ),
      };
      tags.push(tag);
      tagBySourceId.set(`${kind}:${document.id}`, tag);
    }
  }

  const contentTagRelationships: MemexV1Projection["contentTagRelationships"] =
    [];
  const annotationTagSourcePairs: Array<{
    annotationSourceId: string;
    tagId: string;
  }> = [];
  for (const document of params.snapshot.documentsByCollection
    .personalTagConnection) {
    const sourceTagId = stringValue(document.data.personalTag);
    const targetCollection = stringValue(document.data.collection);
    const targetSourceId = stringValue(document.data.objectId);
    if (!sourceTagId || !targetCollection || !targetSourceId) continue;
    const tag = tagBySourceId.get(`tag:${sourceTagId}`);
    if (!tag) {
      increment(skipped, "tag_connection_without_tag");
      continue;
    }
    if (targetCollection === "personalContentMetadata") {
      const target = contentBySourceId.get(targetSourceId);
      if (!target) {
        increment(skipped, "tag_connection_without_content");
        continue;
      }
      contentTagRelationships.push({
        contentSourceId: targetSourceId,
        libraryId: target.libraryId,
        contentId: target.contentId,
        tagId: tag.id,
      });
    } else if (targetCollection === "personalAnnotation") {
      annotationTagSourcePairs.push({
        annotationSourceId: targetSourceId,
        tagId: tag.id,
      });
    }
  }

  for (const entry of entityDocuments(
    params.snapshot.documentsByCollection.personalListEntry,
  )) {
    const contentTarget = contentBySourceId.get(
      stringValue(entry.data.personalContentMetadata) ?? "",
    );
    const listTag = tagBySourceId.get(
      `list:${stringValue(entry.data.personalList) ?? ""}`,
    );
    if (!contentTarget || !listTag) {
      increment(skipped, "list_entry_without_resolved_target");
      continue;
    }
    contentTagRelationships.push({
      contentSourceId: contentTarget.sourceId,
      libraryId: contentTarget.libraryId,
      contentId: contentTarget.contentId,
      tagId: listTag.id,
    });
  }

  const selectorByAnnotationSourceId = new Map<string, MemexV1Document>();
  for (const selector of entityDocuments(
    params.snapshot.documentsByCollection.personalAnnotationSelector,
  )) {
    const annotationSourceId = stringValue(selector.data.personalAnnotation);
    if (
      annotationSourceId &&
      !selectorByAnnotationSourceId.has(annotationSourceId)
    ) {
      selectorByAnnotationSourceId.set(annotationSourceId, selector);
    }
  }
  const annotations: MemexV1ProjectedAnnotation[] = [];
  const skippedAnnotationIds: MemexV1Projection["skippedAnnotationIds"] = [];
  for (const annotation of entityDocuments(
    params.snapshot.documentsByCollection.personalAnnotation,
  )) {
    const parent = contentBySourceId.get(
      stringValue(annotation.data.personalContentMetadata) ?? "",
    );
    if (!parent) {
      increment(skipped, "annotation_without_resolved_parent");
      continue;
    }
    const sourceIdentity = `memex-v1:${params.destinationUserId}:annotation:${annotation.id}`;
    const id = await mapExternalAnnotationContentIdDeterministic({
      externalId: sourceIdentity,
    });
    const selectorDoc = selectorByAnnotationSourceId.get(annotation.id);
    const rawSelector = parseSelector(selectorDoc?.data.selector);
    const images: MemexV1AnnotationImage[] = [];
    const prepareHtml = (html: string | null) =>
      prepareAnnotationImageHtml({
        html,
        userId: params.destinationUserId,
        annotationSourceId: annotation.id,
        parentUrl: parent.url,
        images,
      });
    const body = await prepareHtml(stringValue(annotation.data.body));
    const comment = await prepareHtml(stringValue(annotation.data.comment));
    const selectorId = selectorDoc
      ? await mapExternalSelectorContentIdDeterministic({
          externalId: sourceIdentity,
        })
      : null;
    const selectorProjection = selectorDoc
      ? buildTextSelectorMetadata(rawSelector, body, selectorDoc.id)
      : null;
    const selector =
      selectorId && selectorProjection?.quote
        ? {
            id: selectorId,
            metadata: selectorProjection.metadata,
          }
        : null;
    const bodyContent = !selector && body ? tiptapHtmlDocument(body) : null;
    const bodyText = bodyContent ? semanticText(bodyContent) : null;
    const commentContent = comment ? tiptapHtmlDocument(comment) : null;
    const commentText = commentContent ? semanticText(commentContent) : null;
    const note = commentText ?? (selector ? null : bodyText);
    if (
      !selector &&
      !note &&
      !hasAnnotationImages(bodyContent) &&
      !hasAnnotationImages(commentContent)
    ) {
      increment(skipped, "annotation_without_semantic_content");
      skippedAnnotationIds.push({ annotationId: id, selectorId });
      continue;
    }
    const text = note ?? selectorProjection?.quote ?? "";
    const noteContent =
      commentContent && (commentText || hasAnnotationImages(commentContent))
        ? commentContent
        : null;
    const content = selector
      ? memexReferenceDocument({ selectorId: selector.id, noteContent })
      : {
          type: "doc",
          content: [
            ...(bodyContent &&
            (!noteContent || hasAnnotationImages(bodyContent))
              ? (bodyContent.content ?? [])
              : []),
            ...(noteContent?.content ?? []),
          ],
        };
    annotations.push({
      sourceId: annotation.id,
      externalId: sourceIdentity,
      id,
      libraryId: id,
      parentContentId: parent.contentId,
      parentLibraryId: parent.libraryId,
      createdAt: sourceTimestamp(
        annotation.data.createdWhen,
        annotation.createTime,
      ),
      updatedAt: sourceTimestamp(
        annotation.data.updatedWhen,
        annotation.updateTime ?? annotation.createTime,
      ),
      body,
      comment,
      text,
      content: replaceAnnotationImageNodes(
        content as JSONContent,
      ) as MemexV1ProjectedAnnotation["content"],
      images,
      selector,
    });
  }
  const annotationBySourceId = new Map(
    annotations.map((annotation) => [annotation.sourceId, annotation]),
  );
  const annotationTagRelationships: MemexV1Projection["annotationTagRelationships"] =
    annotationTagSourcePairs.flatMap((pair) => {
      const annotation = annotationBySourceId.get(pair.annotationSourceId);
      if (!annotation) {
        increment(skipped, "annotation_tag_without_annotation");
        return [];
      }
      return [
        {
          annotationSourceId: pair.annotationSourceId,
          annotationId: annotation.id,
          tagId: pair.tagId,
        },
      ];
    });
  for (const entry of entityDocuments(
    params.snapshot.documentsByCollection.personalAnnotationListEntry,
  )) {
    const annotation = annotationBySourceId.get(
      stringValue(entry.data.personalAnnotation) ?? "",
    );
    const listTag = tagBySourceId.get(
      `list:${stringValue(entry.data.personalList) ?? ""}`,
    );
    if (!annotation || !listTag) {
      increment(skipped, "annotation_list_entry_without_resolved_target");
      continue;
    }
    annotationTagRelationships.push({
      annotationSourceId: annotation.sourceId,
      annotationId: annotation.id,
      tagId: listTag.id,
    });
  }

  return {
    projectId: MEMEX_V1_FIREBASE_PROJECT_ID,
    legacyFirebaseUid: params.snapshot.legacyFirebaseUid,
    destinationUserId: params.destinationUserId,
    content,
    tags,
    annotations,
    contentTagRelationships,
    annotationTagRelationships,
    skippedAnnotationIds,
    skipped,
    sourceReadCounts: params.snapshot.readCounts,
  };
}
