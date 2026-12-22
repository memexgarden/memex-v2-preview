import {
  isUuidString,
  mapCanonicalChunkAnchorContentIdDeterministic,
  mapContentSearchChunkIdDeterministic,
} from "@app/common/features/page-interactions";
import { resolvePdfImageSelectorContentIdFromSourceRef } from "~/features/core/utils/image-url";
import { getContentIdForUrl } from "~/features/core/utils/page-interactions";
import {
  buildChatThreadMessageChunks,
  resolveChatThreadChunkIdentity,
  type ChatThreadDurableMessage,
} from "./chat-thread-chunks";
import { extractContentText } from "../../extractors/registry";
import {
  splitAnnotationSections,
  extractAnnotationCompiledText,
} from "../../extractors/shared/annotation";
import { extractChatThreadEmbeddingTexts } from "../../extractors/shared/chat";
import { extractRumbleTranscriptGroups } from "../../extractors/types/rumble";
import { extractWebChunks } from "../../extractors/types/web";
import { extractImageEmbedText } from "../../extractors/types/image";
import {
  extractBookDescriptionText,
  extractBookKindleText,
  extractBookMetadataText,
  extractBookTitleAuthorText,
} from "../../extractors/types/book";
import {
  extractYoutubeDescriptionText,
  extractYoutubePreferredTranscript,
  extractYoutubeSummaryText,
} from "../../extractors/types/youtube";
import { UNEMBEDDED_CHUNK_ROLES } from "./embedded-chunk-roles";
import {
  buildWebSelectorChunkSpecs,
  buildYoutubeSelectorChunkSpecs,
  type SelectorChunkSpec,
} from "./selector-chunks";
import type { PendingEmbedding } from "./types";
import type { FunctionHandlerDeps } from "../../../core/handlers/types";
import { formatStringList } from "./canonical-chunks-helpers";
import {
  buildTextSelectorChunkSeeds,
  buildTitleSelectorChunkSpecs,
  buildTitleChunkSeeds,
  getRowString,
  normalizeChunkText,
} from "./canonical-chunk-seeds";
import { buildPdfChunkSpecs } from "./pdf-chunk-specs";
import {
  buildTwitterChunkSpecs,
  buildLinkedInChunkSpecs,
  buildRedditChunkSpecs,
  buildTiktokChunkSpecs,
  buildFacebookChunkSpecs,
  buildInstagramChunkSpecs,
} from "./social-post-chunk-specs";
import {
  buildSubredditChunkSpecs,
  buildSubstackPublicationChunkSpecs,
  buildTwitterProfileChunkSpecs,
  buildInstagramProfileChunkSpecs,
  buildLinkedInProfileChunkSpecs,
  buildLinkedInCompanyChunkSpecs,
  buildRumbleChannelChunkSpecs,
  buildYoutubeChannelChunkSpecs,
} from "./social-profile-chunk-specs";
import { buildVideoTranscriptSelectorChunkSpecs } from "./video-transcript-chunk-specs";
import {
  type SourceChunkContext,
  resolveAnnotationSourceContext,
} from "./annotation-source-context";
import { withCanonicalChunkContext } from "./canonical-chunk-context";

const SEARCH_CHUNK_STRATEGY_KEY = "canonical-chunks";

const SEARCH_CHUNK_STRATEGY_VERSION = 1;

export type CanonicalChunkSpec = Omit<
  SelectorChunkSpec,
  "selectorContentId" | "selectorLibraryId" | "externalId"
> & {
  externalId: string;
  selectorContentId: string;
  selectorLibraryId?: string;
  searchChunkId?: string;
};

const joinNonEmptyParts = (parts: Array<string | null | undefined>): string =>
  parts
    .map((part) => part?.trim() ?? "")
    .filter((part) => part.length > 0)
    .join("\n\n");

function resolveCanonicalExternalId(params: {
  contentEntityId: string;
  contentType: string;
  externalId?: string | null;
  row: Record<string, unknown>;
}): string {
  const explicitExternalId = params.externalId?.trim();
  if (explicitExternalId) {
    return explicitExternalId;
  }

  if (
    (params.contentType === "web" || params.contentType === "substack") &&
    typeof params.row.url === "string" &&
    params.row.url.trim().length > 0
  ) {
    return getContentIdForUrl(params.row.url);
  }

  if (
    params.contentType === "pdf" &&
    typeof params.row.canonical_fingerprint === "string" &&
    params.row.canonical_fingerprint.trim().length > 0
  ) {
    return params.row.canonical_fingerprint.trim();
  }

  return params.contentEntityId;
}

function buildBookChunkSpecs(params: {
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  const titleText = extractBookTitleAuthorText(params.row);
  const descriptionText = [
    extractBookDescriptionText(params.row),
    formatStringList(params.row.categories),
  ]
    .filter(Boolean)
    .join("\n\n");
  const metadataText = extractBookMetadataText(params.row);
  const kindleText = extractBookKindleText(params.row);

  return buildTextSelectorChunkSeeds({
    items: [
      ...(titleText
        ? [
            {
              chunkRole: "title" as const,
              fieldKey: "title",
              text: titleText,
            },
          ]
        : []),
      ...(descriptionText
        ? [
            {
              chunkRole: "description" as const,
              fieldKey: "description",
              text: descriptionText,
            },
          ]
        : []),
      ...(metadataText
        ? [
            {
              chunkRole: "metadata" as const,
              fieldKey: "metadata",
              text: metadataText,
            },
          ]
        : []),
      ...(kindleText
        ? [
            {
              chunkRole: "kindle" as const,
              fieldKey: "kindle",
              text: kindleText,
            },
          ]
        : []),
    ],
  });
}

async function buildBaseChunkSpecs(params: {
  contentEntityId: string;
  contentType: string;
  row: Record<string, unknown>;
  externalId: string;
}): Promise<SelectorChunkSpec[]> {
  switch (params.contentType) {
    case "web":
    case "substack":
    case "chatgpt":
    case "claude": {
      const chunks = await extractWebChunks(params.row);
      return [
        ...buildTitleSelectorChunkSpecs(params.row),
        ...buildWebSelectorChunkSpecs({
          chunks,
        }),
      ].map((chunk) => ({
        ...chunk,
        externalId: params.externalId,
      }));
    }
    case "youtube":
    case "youtubeShorts": {
      const descriptionText = extractYoutubeDescriptionText(params.row);
      const summaryText = extractYoutubeSummaryText(params.row);
      const transcript = extractYoutubePreferredTranscript(params.row);
      return [
        ...buildTitleSelectorChunkSpecs(params.row),
        ...buildTextSelectorChunkSeeds({
          items: descriptionText
            ? [
                {
                  chunkRole: "description",
                  fieldKey: "description",
                  text: descriptionText,
                  selectorType: "description" as const,
                },
              ]
            : [],
        }),
        ...buildTextSelectorChunkSeeds({
          items: summaryText
            ? [
                {
                  chunkRole: "summary",
                  fieldKey: "summary",
                  text: summaryText,
                  selectorType: "summary" as const,
                },
              ]
            : [],
        }),
        ...(transcript
          ? buildYoutubeSelectorChunkSpecs({
              transcript: transcript.segments,
            })
          : []
        ).map((chunk) => ({
          ...chunk,
          externalId: params.externalId,
        })),
      ];
    }
    case "book":
    case "audiobook":
      return buildBookChunkSpecs(params);
    case "pdf":
      return buildPdfChunkSpecs(params);
    case "twitter":
      return buildTwitterChunkSpecs(params);
    case "linkedin":
      return buildLinkedInChunkSpecs(params);
    case "reddit":
      return buildRedditChunkSpecs(params);
    case "tiktok":
      return buildTiktokChunkSpecs(params);
    case "facebook":
      return buildFacebookChunkSpecs(params);
    case "instagram":
      return buildInstagramChunkSpecs(params);
    case "subreddit":
      return buildSubredditChunkSpecs(params);
    case "substackPublication":
      return buildSubstackPublicationChunkSpecs(params);
    case "twitterProfile":
      return buildTwitterProfileChunkSpecs(params);
    case "instagramProfile":
      return buildInstagramProfileChunkSpecs(params);
    case "linkedinProfile":
      return buildLinkedInProfileChunkSpecs(params);
    case "linkedinCompany":
      return buildLinkedInCompanyChunkSpecs(params);
    case "rumble":
      return [
        ...buildTitleSelectorChunkSpecs(params.row),
        ...buildVideoTranscriptSelectorChunkSpecs(
          extractRumbleTranscriptGroups(params.row),
        ),
      ];
    case "rumbleChannel":
      return buildRumbleChannelChunkSpecs(params);
    case "youtubeChannel":
      return buildYoutubeChannelChunkSpecs(params);
    case "annotation": {
      const sections = splitAnnotationSections(
        extractAnnotationCompiledText(params.row),
      );
      return buildTextSelectorChunkSeeds({
        items: [
          ...(sections.mainText
            ? [
                {
                  chunkRole: "text" as const,
                  fieldKey: "text",
                  text: sections.mainText,
                },
              ]
            : []),
          ...sections.referenceTexts.map((text, index) => ({
            chunkRole: "reference" as const,
            fieldKey: "referenceChunk",
            text,
            index,
          })),
        ],
      });
    }
    case "chatThread": {
      const messages = Array.isArray(params.row.messages)
        ? (params.row.messages as ChatThreadDurableMessage[])
        : [];
      const messageChunks = buildChatThreadMessageChunks(messages);
      if (messageChunks.length > 0) {
        return buildTextSelectorChunkSeeds({
          items: [...buildTitleChunkSeeds(params.row), ...messageChunks],
        });
      }

      return buildTextSelectorChunkSeeds({
        items: [
          ...buildTitleChunkSeeds(params.row),
          ...extractChatThreadEmbeddingTexts(messages).map((text, index) => ({
            chunkRole: "chunk" as const,
            fieldKey: "message",
            text,
            index,
          })),
        ],
      });
    }
    case "image": {
      const descriptionText = extractImageEmbedText(params.row);
      const assetId = getRowString(params.row, "asset_id") || params.row.id;
      const storagePath = getRowString(params.row, "storage_path");
      const mimeType = getRowString(params.row, "mime_type");

      return buildTextSelectorChunkSeeds({
        items: descriptionText
          ? [
              {
                chunkRole: "imageDescription" as const,
                fieldKey: "imageDescription",
                text: descriptionText,
                selectorType: "image_description" as const,
                metadata: {
                  ...(typeof assetId === "string" && assetId.trim().length > 0
                    ? { asset_id: assetId.trim() }
                    : {}),
                  ...(storagePath ? { storage_path: storagePath } : {}),
                  ...(mimeType ? { mime_type: mimeType } : {}),
                },
              },
            ]
          : [],
      });
    }
    default: {
      const embedText = await extractContentText(
        params.contentType,
        params.row,
        "embed",
      );
      return buildTextSelectorChunkSeeds({
        items: embedText
          ? [{ chunkRole: "main", fieldKey: "main", text: embedText }]
          : [],
      });
    }
  }
}

export async function buildCanonicalChunkSpecs(params: {
  contentEntityId: string;
  contentType: string;
  externalId?: string | null;
  row: Record<string, unknown>;
  userId?: string | null;
  sourceContext?: SourceChunkContext | null;
}): Promise<CanonicalChunkSpec[]> {
  const externalId = resolveCanonicalExternalId({
    contentEntityId: params.contentEntityId,
    contentType: params.contentType,
    externalId: params.externalId,
    row: params.row,
  });
  const baseChunks = (
    await buildBaseChunkSpecs({
      contentEntityId: params.contentEntityId,
      contentType: params.contentType,
      row: params.row,
      externalId,
    })
  )
    .map((chunk) =>
      withCanonicalChunkContext({
        contentType: params.contentType,
        row: params.row,
        spec: chunk,
        sourceContext: params.sourceContext,
      }),
    )
    .map((chunk) => ({
      ...chunk,
      text: normalizeChunkText(chunk.text),
    }))
    .filter((chunk) => chunk.text.length > 0);

  let nextChatMessageOrdinal = 0;
  const chatMessageOrdinals = baseChunks.map((chunk) =>
    params.contentType === "chatThread" && chunk.selectorType !== "title"
      ? nextChatMessageOrdinal++
      : 0,
  );

  return Promise.all(
    baseChunks.map(async (chunk, index) => {
      const anchorText = normalizeChunkText(chunk.anchorText ?? chunk.text);
      const selectorContentId =
        chunk.selectorType === "image_description" &&
        typeof chunk.metadata?.asset_id === "string" &&
        isUuidString(chunk.metadata.asset_id.trim()) &&
        chunk.metadata.asset_id.trim() !== params.contentEntityId
          ? chunk.metadata.asset_id.trim()
          : chunk.selectorType === "image_description" &&
              typeof chunk.metadata?.source_ref === "string"
            ? (resolvePdfImageSelectorContentIdFromSourceRef({
                sourceRef: chunk.metadata.source_ref,
              }) ??
              (await mapCanonicalChunkAnchorContentIdDeterministic({
                externalId,
                fieldKey: chunk.fieldKey,
                ...(chunk.itemKey ? { itemKey: chunk.itemKey } : {}),
                index: chunk.index ?? index,
              })))
            : await mapCanonicalChunkAnchorContentIdDeterministic({
                externalId,
                fieldKey: chunk.fieldKey,
                ...(chunk.itemKey ? { itemKey: chunk.itemKey } : {}),
                index: chunk.index ?? index,
              });
      const { asset_id: _assetId, ...metadataWithoutAssetId } =
        chunk.metadata ?? {};
      const metadata =
        chunk.selectorType === "image_description"
          ? metadataWithoutAssetId
          : chunk.metadata;
      const resolvedIdentity =
        params.contentType === "chatThread"
          ? await resolveChatThreadChunkIdentity({
              contentEntityId: params.contentEntityId,
              chunk,
              messageOrdinal: chatMessageOrdinals[index] ?? 0,
            })
          : {
              ordinal: index,
              searchChunkId: await mapContentSearchChunkIdDeterministic({
                contentEntityId: params.contentEntityId,
                strategyKey: SEARCH_CHUNK_STRATEGY_KEY,
                strategyVersion: SEARCH_CHUNK_STRATEGY_VERSION,
                chunkKind: chunk.selectorType,
                ordinal: index,
              }),
            };

      return {
        ...chunk,
        metadata,
        index: resolvedIdentity.ordinal,
        anchorText,
        externalId,
        selectorContentId,
        selectorLibraryId: selectorContentId,
        searchChunkId: resolvedIdentity.searchChunkId,
      };
    }),
  );
}

export async function buildCanonicalChunkSpecsForIndexing(params: {
  deps: FunctionHandlerDeps;
  contentEntityId: string;
  contentType: string;
  externalId?: string | null;
  row: Record<string, unknown>;
  userId: string | null;
}): Promise<CanonicalChunkSpec[]> {
  const row = { ...params.row };
  if (params.contentType === "pdf" && !Array.isArray(row.pages)) {
    const pages = await params.deps.storage.search.getPdfDocumentPages(
      params.contentEntityId,
    );

    row.pages = (pages ?? []).map((page) => ({
      pageNumber: page.page_number,
      text: page.text ?? "",
    }));
  }

  const sourceContext =
    params.contentType === "annotation"
      ? await resolveAnnotationSourceContext({
          deps: params.deps,
          contentEntityId: params.contentEntityId,
        })
      : null;

  return buildCanonicalChunkSpecs({
    contentEntityId: params.contentEntityId,
    contentType: params.contentType,
    externalId: params.externalId,
    row,
    userId: params.userId,
    sourceContext,
  });
}

export async function materializeCanonicalChunks(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  parentContentEntityId: string;
  parentLibraryId: string;
  parentContentType: string;
  externalId?: string | null;
  row: Record<string, unknown>;
}): Promise<CanonicalChunkSpec[]> {
  return buildCanonicalChunkSpecsForIndexing({
    deps: params.deps,
    contentEntityId: params.parentContentEntityId,
    contentType: params.parentContentType,
    externalId: params.externalId,
    row: params.row,
    userId: params.userId,
  });
}

export function canonicalChunksToPendingEmbeddings(
  chunks: CanonicalChunkSpec[],
): PendingEmbedding[] {
  return chunks
    .filter((chunk) => !UNEMBEDDED_CHUNK_ROLES.includes(chunk.chunkRole))
    .map((chunk) => ({
      type: chunk.chunkRole,
      text: chunk.text,
      metadata: chunk.metadata,
      sourceContentEntityId: chunk.selectorContentId,
      searchChunkId: chunk.searchChunkId,
    }));
}
