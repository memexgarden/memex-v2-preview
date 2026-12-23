import {
  type PlainTextLinkOptions,
  getPlainTextSegments,
  getPlainTextShownText,
} from "../result-cards/utils/plain-text-segments";
import {
  RESULT_CARD_BODY_LINE_HEIGHT_PX,
  RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
  type ResultCardTextBodyLayout,
  measureTextBodyLayout,
} from "../result-cards/utils/text-body-layout";
import { SHRUNK_TEXT_LINES_WITHOUT_MEDIA } from "../result-cards/constants";
import type { SearchResultEntity } from "../../types";
import type { SearchSnippet } from "./search-logic-types";
import type {
  SocialPostMediaEntry,
  TweetContentEntity,
  TweetMediaEntry,
} from "@app/common/features/page-interactions/types";
import { decodeHTML } from "@app/common/features/core/utils/html-utils";
import { extractSnippetsFromChunkMatches } from "../../utils/search-snippets";
import { splitLatexSegments } from "@/features/search/utils/latex-segments";

/** Layout constants and text helpers that the card height models share. */

export const SM_BREAKPOINT_PX = 640;

export const BODY_FONT = '16px "Cal Sans"';

// Header chrome heights:
export const TITLE_ROW_MARGIN_BOTTOM_PX = 8;

export const TITLE_ROW_TEXT_HEIGHT_PX = 16;

export const PDF_TITLE_ICON_HEIGHT_PX = 22;

export const WEB_METADATA_LINE_MARGIN_BOTTOM_PX = 12;

export const WEB_METADATA_FAVICON_HEIGHT_PX = 18;

export const WEB_METADATA_TEXT_HEIGHT_PX = 14;

export const WEB_TEXT_SECTION_PT_PX = 4;

export const PDF_CONTENT_GAP_PX = 4;

export const SOCIAL_AUTHOR_HEADER_WITH_META_PX = 50; // 20 + 2 + 20 + mb-2 (8)

export const SOCIAL_AUTHOR_HEADER_NO_META_PX = 40; // 32 (avatar) + mb-2 (8)

// f3-SocialTitle has mt-2 (8px), which collapses with SocialAuthorHeader's mb-2 (8px).
export const SOCIAL_TITLE_MARGIN_TOP_PX = 0;

export const PROFILE_BANNER_GAP_PX = 8;

export const INSTAGRAM_PROFILE_FOOTER_HEIGHT_PX = 40; // mt-4 (16) + h-6 (24)

export const INSTAGRAM_PROFILE_EMPTY_FOOTER_MARGIN_PX = 16; // mt-4 wrapper still mounts even when InstagramProfileFooter returns null

export const SUBSTACK_PUB_HEADER_WITH_URL_HEIGHT_PX = 51; // 24 (name) + 3 (gap-0.75) + 24 (url)

export const SUBSTACK_PUB_HEADER_NO_URL_HEIGHT_PX = 44; // w-11 h-11 avatar box

// Media heights:
export const IMAGE_CARD_FIXED_MEDIA_HEIGHT_PX = 200;

export const QUOTED_TWEET_LOADING_MIN_HEIGHT_PX = 150;

export const BOOK_MIN_HEIGHT_PX = 230;

export const SOCIAL_MEDIA_AND_QUOTE_GAP_PX = 8;

// Match snippets & markdown layout constants (match snippet-text-body-layout.ts & markdown-elements.tsx):
const MAX_VISIBLE_MATCH_SNIPPETS = 3;

const SNIPPET_HORIZONTAL_PADDING_PX = 24;

const SNIPPET_VERTICAL_PADDING_PX = 16;

const SNIPPET_GAP_PX = 12;

export const trimNonEmpty = (value: unknown): string | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const isTimestampSnippet = (
  snippet: SearchSnippet,
): snippet is { text: string; offset: number } => typeof snippet !== "string";

export const mergeDisplaySnippets = (params: {
  snippets?: SearchSnippet[];
  chunkMatches?: SearchResultEntity["searchChunkMatches"];
}): SearchSnippet[] => {
  const directSnippets = params.snippets ?? [];
  const chunkDerivedSnippets = extractSnippetsFromChunkMatches(
    params.chunkMatches,
    MAX_VISIBLE_MATCH_SNIPPETS,
  ) as SearchSnippet[];
  if (directSnippets.length === 0) {
    return chunkDerivedSnippets;
  }
  if (!chunkDerivedSnippets.some(isTimestampSnippet)) {
    return directSnippets;
  }
  return directSnippets.map((snippet, index) => {
    if (isTimestampSnippet(snippet)) {
      return snippet;
    }
    const exactMatch = chunkDerivedSnippets.find(
      (candidate) =>
        isTimestampSnippet(candidate) && candidate.text === snippet,
    );
    if (exactMatch != null) {
      return exactMatch;
    }
    const indexedCandidate = chunkDerivedSnippets[index];
    if (
      indexedCandidate != null &&
      isTimestampSnippet(indexedCandidate) &&
      indexedCandidate.text === snippet
    ) {
      return indexedCandidate;
    }
    return snippet;
  });
};

export const describeSnippets = (
  displaySnippets: SearchSnippet[],
): ResultCardTextBodyLayout | null => {
  const visible = displaySnippets.slice(0, MAX_VISIBLE_MATCH_SNIPPETS);
  if (visible.length === 0 || visible.some(isTimestampSnippet)) {
    return null;
  }
  return {
    kind: "blocks",
    blocks: visible.map((snippet, index) => ({
      text: snippet as string,
      preserveLineBreaks: true,
      horizontalPaddingPx: SNIPPET_HORIZONTAL_PADDING_PX,
      verticalSpacePx:
        SNIPPET_VERTICAL_PADDING_PX +
        (index < visible.length - 1 ? SNIPPET_GAP_PX : 0),
    })),
    horizontalInsetPx: RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
  };
};

export const getTweetDisplayText = (entity: TweetContentEntity): string =>
  decodeHTML(entity.text)
    ?.replace(/https:\/\/t\.co\/\w+/g, "")
    .trim() ?? "";

export const estimateTweetTextLineCount = (text: string): number =>
  text
    .split(/\n+/)
    .reduce(
      (lineCount, line) =>
        lineCount + Math.max(1, Math.ceil(line.trim().length / 56)),
      0,
    );

export const hasMediaPreviewEntries = (
  entries: Array<SocialPostMediaEntry | TweetMediaEntry>,
): boolean =>
  entries.some((entry) => {
    if (entry.type === "youtube") {
      return false;
    }
    if (entry.type === "video") {
      return (
        trimNonEmpty(entry.thumbnail?.original_url) != null ||
        trimNonEmpty(entry.thumbnail?.asset_id) != null
      );
    }
    return (
      trimNonEmpty(entry.original_url) != null ||
      trimNonEmpty(entry.asset_id) != null
    );
  });

export const hasLatexFormula = (text: string): boolean =>
  text.length > 0 &&
  splitLatexSegments(text).some((segment) => segment.type === "latex");

export const getAspectHeightPx = (
  mediaWidthPx: number,
  aspectRatioWidth: number,
  aspectRatioHeight: number,
): number => (mediaWidthPx * aspectRatioHeight) / aspectRatioWidth;

export const getDisplayHost = (url: string | undefined): string | undefined => {
  const trimmed = trimNonEmpty(url);
  if (!trimmed) {
    return undefined;
  }
  const withProtocol = /^(?:[a-z][a-z\d+\-.]*:)?\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    return new URL(withProtocol).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
};

export const resolveTextBodyHeight = (params: {
  textBody: ResultCardTextBodyLayout | null;
  cardWidthPx: number;
  collapsedLineCount?: number;
}): {
  exact: boolean;
  heightPx: number;
  isOverflowing?: boolean;
  reason?: string;
} => {
  if (params.textBody == null) {
    return {
      exact: false,
      heightPx:
        (params.collapsedLineCount ?? SHRUNK_TEXT_LINES_WITHOUT_MEDIA) *
        RESULT_CARD_BODY_LINE_HEIGHT_PX,
      reason: "unmodelled-text-body",
    };
  }
  const measurement = measureTextBodyLayout({
    textBody: params.textBody,
    cardWidthPx: params.cardWidthPx,
    collapsedLineCount: params.collapsedLineCount,
  });
  if (measurement == null) {
    return {
      exact: false,
      heightPx:
        (params.collapsedLineCount ?? SHRUNK_TEXT_LINES_WITHOUT_MEDIA) *
        RESULT_CARD_BODY_LINE_HEIGHT_PX,
      reason: "invalid-card-width",
    };
  }
  if (measurement.isOverflowing && measurement.hasBlockVerticalSpacing) {
    return {
      exact: false,
      heightPx: measurement.renderedHeightPx,
      isOverflowing: true,
      reason: "clamped-snippet-boxes",
    };
  }
  return {
    exact: true,
    heightPx: measurement.renderedHeightPx,
    isOverflowing: measurement.isOverflowing,
  };
};

export const describePlainTextBody = (params: {
  text: string | undefined;
  displaySnippets: SearchSnippet[];
  preserveLineBreaks: boolean;
  linkOptions?: PlainTextLinkOptions;
}): ResultCardTextBodyLayout | null => {
  if (params.displaySnippets.length > 0) {
    return describeSnippets(params.displaySnippets);
  }
  if (!params.text) {
    return { kind: "never-clamped" };
  }
  const shownText = params.preserveLineBreaks
    ? getPlainTextShownText(
        getPlainTextSegments(params.text, params.linkOptions ?? {}),
      )
    : params.text;
  return {
    kind: "blocks",
    blocks: [
      {
        text: shownText,
        preserveLineBreaks: params.preserveLineBreaks,
      },
    ],
    horizontalInsetPx: RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
  };
};
