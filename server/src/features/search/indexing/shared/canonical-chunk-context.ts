import {
  applyChunkContext,
  type ChunkContextLine,
} from "../../extractors/shared/chunk-context";
import type { SelectorChunkSpec } from "./selector-chunks";
import { formatStringList } from "./canonical-chunks-helpers";
import type { SourceChunkContext } from "./annotation-source-context";
import {
  normalizeChunkText,
  getRowString,
  getFirstRowString,
} from "./canonical-chunk-seeds";

export function withCanonicalChunkContext(params: {
  contentType: string;
  row: Record<string, unknown>;
  spec: SelectorChunkSpec;
  sourceContext?: SourceChunkContext | null;
}): SelectorChunkSpec {
  if (
    params.contentType === "web" ||
    params.contentType === "substack" ||
    params.contentType === "twitterProfile" ||
    params.contentType === "chatThread" ||
    params.spec.chunkRole.startsWith("social_") ||
    params.spec.chunkRole === "title"
  ) {
    return params.spec;
  }

  const bodyText = normalizeChunkText(params.spec.text);
  if (bodyText.length === 0) {
    return params.spec;
  }

  const contextualText = applyChunkContext({
    contextLines: buildCanonicalChunkContextLines(params),
    bodyText,
  });

  return {
    ...params.spec,
    text: contextualText,
    anchorText: normalizeChunkText(params.spec.anchorText ?? params.spec.text),
  };
}

function buildCanonicalChunkContextLines(params: {
  contentType: string;
  row: Record<string, unknown>;
  spec: SelectorChunkSpec;
  sourceContext?: SourceChunkContext | null;
}): ChunkContextLine[] {
  const { contentType, row, spec, sourceContext } = params;

  switch (contentType) {
    case "youtube":
    case "youtubeShorts":
      return [
        { label: "Title", value: getRowString(row, "title") },
        { label: "Channel", value: getRowString(row, "channel_title") },
        { label: "Time", value: formatTimeRange(spec) },
      ];
    case "rumble":
      return [
        { label: "Title", value: getRowString(row, "title") },
        { label: "Channel", value: getRowString(row, "author_name") },
        { label: "Time", value: formatTimeRange(spec) },
      ];
    case "rumbleChannel":
      return [{ label: "Channel", value: getRowString(row, "title") }];
    case "pdf":
      return [
        { label: "Title", value: getRowString(row, "title") },
        { label: "Pages", value: formatPageRange(spec.metadata) },
      ];
    case "reddit":
      return [
        { label: "Title", value: getRowString(row, "title") },
        {
          label: "Subreddit",
          value: getRowString(row, "subreddit_name"),
        },
        {
          label: "Author",
          value: formatAuthorContext(row, contentType),
        },
        {
          label: "Post",
          value: isMediaDerivedChunk(spec) ? getRowString(row, "text") : null,
        },
        { label: "Time", value: formatTimeRange(spec) },
      ];
    case "twitter":
    case "linkedin":
    case "facebook":
    case "instagram":
      return [
        {
          label: "Author",
          value: formatAuthorContext(row, contentType),
        },
        {
          label: "Post",
          value: isMediaDerivedChunk(spec) ? getRowString(row, "text") : null,
        },
        { label: "Time", value: formatTimeRange(spec) },
      ];
    case "tiktok":
      return [
        {
          label: "Author",
          value: formatAuthorContext(row, contentType),
        },
        {
          label: "Post",
          value: isMediaDerivedChunk(spec)
            ? getRowString(row, "description")
            : null,
        },
        { label: "Time", value: formatTimeRange(spec) },
      ];
    case "image":
      return [
        {
          label: "Source",
          value: getFirstRowString(row, ["source_title", "title"]),
        },
      ];
    case "annotation":
      return [
        { label: "Source", value: sourceContext?.title },
        {
          label: "Source type",
          value: sourceContext
            ? formatContentTypeContext(sourceContext.contentType)
            : null,
        },
      ];
    case "subreddit":
      return [
        { label: "Title", value: getRowString(row, "title") },
        {
          label: "Subreddit",
          value: getRowString(row, "subreddit_name"),
        },
      ];
    case "substackPublication":
      return [
        { label: "Publication", value: getRowString(row, "title") },
        { label: "Author", value: getRowString(row, "author_name") },
      ];
    case "twitterProfile":
    case "instagramProfile":
    case "linkedinProfile":
      return buildProfileChunkContextLines(row);
    case "linkedinCompany":
      return [{ label: "Company", value: getRowString(row, "name") }];
    case "youtubeChannel":
      return [
        { label: "Channel", value: getRowString(row, "title") },
        { label: "Handle", value: getRowString(row, "channel_handle") },
      ];
    case "book":
    case "audiobook":
      return [
        { label: "Title", value: getRowString(row, "title") },
        { label: "Authors", value: formatStringList(row.authors) },
        { label: "Narrators", value: formatStringList(row.narrators) },
      ];
    default:
      return [];
  }
}

function formatContentTypeContext(contentType: string): string {
  switch (contentType) {
    case "web":
    case "substack":
      return "Web page";
    case "pdf":
      return "PDF";
    case "youtube":
    case "youtubeShorts":
      return "YouTube video";
    case "rumble":
      return "Rumble video";
    case "twitter":
      return "Tweet";
    case "instagram":
      return "Instagram post";
    case "instagramProfile":
      return "Instagram profile";
    case "reddit":
      return "Reddit post";
    case "image":
      return "Image";
    default:
      return contentType;
  }
}

function formatAuthorContext(
  row: Record<string, unknown>,
  contentType: string,
): string {
  if (contentType === "tiktok") {
    const author =
      row.author && typeof row.author === "object" && !Array.isArray(row.author)
        ? (row.author as {
            nickname?: unknown;
            uniqueId?: unknown;
          })
        : null;
    return formatNameAndHandle({
      name: typeof author?.nickname === "string" ? author.nickname : "",
      handle: typeof author?.uniqueId === "string" ? author.uniqueId : "",
    });
  }

  return formatNameAndHandle({
    name: getRowString(row, "author_name"),
    handle: getRowString(row, "author_handle"),
  });
}

export function buildProfileChunkContextLines(
  row: Record<string, unknown>,
): ChunkContextLine[] {
  return [
    {
      label: "Profile",
      value: formatNameAndHandle({
        name: getRowString(row, "author_name"),
        handle: getRowString(row, "author_handle"),
      }),
    },
  ];
}

function formatNameAndHandle(params: { name: string; handle: string }): string {
  const name = params.name.trim();
  const handle = params.handle.trim();
  const displayHandle =
    handle.length > 0 && !handle.startsWith("@") ? `@${handle}` : handle;

  if (
    name.length > 0 &&
    displayHandle.length > 0 &&
    name.toLowerCase() !== displayHandle.toLowerCase()
  ) {
    return `${name} (${displayHandle})`;
  }

  return name || displayHandle;
}

function isMediaDerivedChunk(spec: SelectorChunkSpec): boolean {
  return (
    spec.chunkRole === "imageDescription" ||
    spec.chunkRole === "videoSummary" ||
    spec.chunkRole === "video_transcript" ||
    spec.selectorType === "image_description" ||
    spec.selectorType === "transcript_chunk"
  );
}

function formatTimeRange(spec: SelectorChunkSpec): string | null {
  if (typeof spec.startTime !== "number" || typeof spec.endTime !== "number") {
    return null;
  }

  return `${formatTimestamp(spec.startTime)}-${formatTimestamp(spec.endTime)}`;
}

function formatTimestamp(seconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainingSeconds = safeSeconds % 60;
  const paddedMinutes =
    hours > 0 ? String(minutes).padStart(2, "0") : String(minutes);
  const paddedSeconds = String(remainingSeconds).padStart(2, "0");

  return hours > 0
    ? `${hours}:${paddedMinutes}:${paddedSeconds}`
    : `${paddedMinutes}:${paddedSeconds}`;
}

function formatPageRange(
  metadata: Record<string, unknown> | undefined,
): string {
  const pageStart = toPositiveInteger(metadata?.pageStart);
  const pageEnd = toPositiveInteger(metadata?.pageEnd);

  if (pageStart == null && pageEnd == null) {
    return "";
  }
  if (pageStart != null && pageEnd != null && pageEnd !== pageStart) {
    return `${pageStart}-${pageEnd}`;
  }

  return String(pageStart ?? pageEnd);
}

function toPositiveInteger(value: unknown): number | null {
  const numberValue = typeof value === "number" ? value : Number(value);
  return Number.isInteger(numberValue) && numberValue > 0 ? numberValue : null;
}
