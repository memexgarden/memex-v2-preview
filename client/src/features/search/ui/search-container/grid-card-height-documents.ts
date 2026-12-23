import type {
  AnnotationEntity,
  AudiobookContentEntity,
  BookContentEntity,
  ChatThreadEntity,
  ImageContentEntity,
  PageEntity,
  PdfContentEntity,
  SubstackPostEntity,
} from "@app/common/features/page-interactions/types";
import {
  BODY_FONT,
  BOOK_MIN_HEIGHT_PX,
  IMAGE_CARD_FIXED_MEDIA_HEIGHT_PX,
  PDF_CONTENT_GAP_PX,
  PDF_TITLE_ICON_HEIGHT_PX,
  TITLE_ROW_MARGIN_BOTTOM_PX,
  TITLE_ROW_TEXT_HEIGHT_PX,
  WEB_METADATA_FAVICON_HEIGHT_PX,
  WEB_METADATA_LINE_MARGIN_BOTTOM_PX,
  WEB_METADATA_TEXT_HEIGHT_PX,
  WEB_TEXT_SECTION_PT_PX,
  describePlainTextBody,
  getAspectHeightPx,
  getDisplayHost,
  hasLatexFormula,
  resolveTextBodyHeight,
  trimNonEmpty,
} from "./grid-card-height-layout";
import type {
  GridCardHeightInput,
  GridCardHeightResult,
} from "./grid-card-height-types";
import {
  RESULT_CARD_BODY_LINE_HEIGHT_PX,
  RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
  measureCustomTextBlockHeightPx,
} from "../result-cards/utils/text-body-layout";
import { SHRUNK_TEXT_LINES_WITHOUT_MEDIA } from "../result-cards/constants";
import type { SearchResultEntity } from "../../types";
import { estimatePlainTextAnnotationHeight } from "./grid-card-height-helpers";
import { getChatThreadPreviewText } from "../utils/safe-content";

/** Height models of the document cards: web pages, PDFs, images, chat threads, books, annotations and selectors. */

/** Web page, Substack post and AI chat export cards. */
export const estimateWebCardHeight = ({
  entity,
  cardWidthPx,
  mediaWidthPx,
  displaySnippets,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const webEntity = entity as PageEntity | SubstackPostEntity;
  const hasMedia = trimNonEmpty(webEntity.image_url) != null;
  const mediaHeightPx = hasMedia ? getAspectHeightPx(mediaWidthPx, 16, 9) : 0;
  const hasFavicon =
    trimNonEmpty(webEntity.favicon_url) != null ||
    trimNonEmpty(webEntity.url) != null;
  const hasMetadataParts =
    getDisplayHost(webEntity.url) != null ||
    trimNonEmpty(webEntity.author) != null ||
    (typeof webEntity.published_at === "number" &&
      Number.isFinite(webEntity.published_at));
  const hasText = Boolean(webEntity.description || displaySnippets.length);
  const metadataLineHeightPx =
    hasFavicon || hasMetadataParts
      ? (hasFavicon
          ? WEB_METADATA_FAVICON_HEIGHT_PX
          : WEB_METADATA_TEXT_HEIGHT_PX) +
        (hasText ? WEB_METADATA_LINE_MARGIN_BOTTOM_PX : 0)
      : 0;
  const headerHeightPx =
    TITLE_ROW_TEXT_HEIGHT_PX +
    TITLE_ROW_MARGIN_BOTTOM_PX +
    metadataLineHeightPx +
    (hasText ? WEB_TEXT_SECTION_PT_PX : 0);
  const collapsedLines = hasMedia ? 2 : SHRUNK_TEXT_LINES_WITHOUT_MEDIA;
  const textBody = describePlainTextBody({
    text: webEntity.description,
    displaySnippets,
    preserveLineBreaks: false,
  });
  const textResult = resolveTextBodyHeight({
    textBody,
    cardWidthPx,
    collapsedLineCount: collapsedLines,
  });
  return finalize({
    hasMedia,
    hasChildren: true,
    childrenHeightPx: headerHeightPx + textResult.heightPx,
    mediaHeightPx,
    exact: textResult.exact,
    isCompact: textResult.isOverflowing,
    reason: textResult.reason,
  });
};

/** PDF cards. */
export const estimatePdfCardHeight = ({
  entity,
  cardWidthPx,
  mediaWidthPx,
  isSmallViewport,
  displaySnippets,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const pdfEntity = entity as PdfContentEntity;
  const pdfStatus = (pdfEntity as SearchResultEntity & { status?: string })
    .status;
  const isUploading = entity.pendingPdfImport?.status === "uploading";
  const isMetadataLoading =
    isUploading ||
    pdfStatus === "indexing-started" ||
    pdfStatus === "pending" ||
    pdfStatus === "queued" ||
    pdfStatus === "running";
  const hasMedia = !isUploading;
  const mediaHeightPx = hasMedia ? getAspectHeightPx(mediaWidthPx, 16, 9) : 0;
  const abstract = pdfEntity.abstract?.trim() ?? "";
  const hasLatexInBody =
    hasLatexFormula(pdfEntity.title ?? "") ||
    displaySnippets.some((snippet) =>
      hasLatexFormula(typeof snippet === "string" ? snippet : snippet.text),
    ) ||
    (displaySnippets.length === 0 && hasLatexFormula(abstract));
  const authors = Array.isArray(pdfEntity.authors)
    ? pdfEntity.authors
        .map((author) => author.trim())
        .filter((author) => author.length > 0)
        .join(", ")
    : "";
  const hasPublishedYear =
    typeof pdfEntity.published_at === "number" &&
    Number.isFinite(pdfEntity.published_at);
  const hasMetadataSubtitle =
    displaySnippets.length === 0 && (authors.length > 0 || hasPublishedYear);
  const yearBadgeHeightPx = isSmallViewport ? 22 : 18;
  const metadataSubtitleHeightPx = hasMetadataSubtitle
    ? (hasPublishedYear ? yearBadgeHeightPx : WEB_METADATA_TEXT_HEIGHT_PX) +
      WEB_METADATA_LINE_MARGIN_BOTTOM_PX
    : 0;
  const hasPreviewContent =
    displaySnippets.length > 0 || abstract.length > 0 || isMetadataLoading;
  const gapPx =
    hasMetadataSubtitle && hasPreviewContent ? PDF_CONTENT_GAP_PX : 0;
  const titleRowHeightPx =
    PDF_TITLE_ICON_HEIGHT_PX + TITLE_ROW_MARGIN_BOTTOM_PX;
  const collapsedLines = hasMedia ? 2 : SHRUNK_TEXT_LINES_WITHOUT_MEDIA;
  if (
    hasLatexInBody ||
    (displaySnippets.length === 0 && abstract.length === 0 && isMetadataLoading)
  ) {
    return finalize({
      hasMedia,
      hasChildren: true,
      childrenHeightPx:
        titleRowHeightPx +
        metadataSubtitleHeightPx +
        gapPx +
        collapsedLines * RESULT_CARD_BODY_LINE_HEIGHT_PX,
      mediaHeightPx,
      exact: false,
      reason: hasLatexInBody ? "pdf-latex" : "pdf-loading",
    });
  }
  const textBody = describePlainTextBody({
    text: abstract || undefined,
    displaySnippets,
    preserveLineBreaks: false,
  });
  const textResult = resolveTextBodyHeight({
    textBody,
    cardWidthPx,
    collapsedLineCount: collapsedLines,
  });
  return finalize({
    hasMedia,
    hasChildren: true,
    childrenHeightPx:
      titleRowHeightPx + metadataSubtitleHeightPx + gapPx + textResult.heightPx,
    mediaHeightPx,
    exact: textResult.exact,
    reason: textResult.reason,
  });
};

/** Image cards: a fixed media frame. */
export const estimateImageCardHeight = ({
  entity,
  context,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const imageEntity = entity as ImageContentEntity;
  if (imageEntity.is_reference) {
    return { kind: "exact", heightPx: 0 };
  }
  const hasMedia =
    trimNonEmpty(entity.pendingImageUpload?.previewUrl) != null ||
    trimNonEmpty(context.userId ?? context.currentUserId) != null;
  return finalize({
    hasMedia,
    hasChildren: false,
    childrenHeightPx: 0,
    mediaHeightPx: hasMedia ? IMAGE_CARD_FIXED_MEDIA_HEIGHT_PX : 0,
    exact: true,
  });
};

/** Chat thread cards. */
export const estimateChatThreadCardHeight = ({
  entity,
  cardWidthPx,
  mediaWidthPx,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const threadEntity = entity as ChatThreadEntity;
  const firstMessage = getChatThreadPreviewText(threadEntity);
  const mediaHeightPx = getAspectHeightPx(mediaWidthPx, 16, 9);
  const textWidthPx = cardWidthPx - RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX;
  const messageMeasured = firstMessage
    ? measureCustomTextBlockHeightPx({
        text: firstMessage,
        widthPx: textWidthPx,
        font: BODY_FONT,
        lineHeightPx: RESULT_CARD_BODY_LINE_HEIGHT_PX,
        preserveLineBreaks: false,
      })
    : { heightPx: 0 };
  return finalize({
    hasMedia: true,
    hasChildren: true,
    childrenHeightPx:
      TITLE_ROW_TEXT_HEIGHT_PX +
      TITLE_ROW_MARGIN_BOTTOM_PX +
      messageMeasured.heightPx,
    mediaHeightPx,
    exact: true,
  });
};

/** Book and audiobook cards. */
export const estimateBookCardHeight = ({
  entity,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const bookEntity = entity as BookContentEntity | AudiobookContentEntity;
  const hasCover = trimNonEmpty(bookEntity.cover_url) != null;
  return finalize({
    hasMedia: false,
    hasChildren: true,
    childrenHeightPx: BOOK_MIN_HEIGHT_PX,
    mediaHeightPx: 0,
    exact: !hasCover,
    reason: hasCover ? "book-cover-natural-ratio" : undefined,
  });
};

/** Annotation cards. */
export const estimateAnnotationCardHeight = ({
  entity,
  context,
  cardWidthPx,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const annotationResult = estimatePlainTextAnnotationHeight({
    entity: entity as AnnotationEntity & SearchResultEntity,
    cardWidthPx,
    context,
  });
  return finalize({
    hasMedia: false,
    hasChildren: true,
    childrenHeightPx: annotationResult.contentHeightPx,
    mediaHeightPx: 0,
    exact: annotationResult.exact,
    isCompact: annotationResult.isFolded,
    reason: annotationResult.reason,
  });
};

/** Selector cards: the referenced content is measured in the DOM. */
export const estimateSelectorCardHeight = ({
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  return finalize({
    hasMedia: false,
    hasChildren: true,
    childrenHeightPx: 140,
    mediaHeightPx: 0,
    exact: false,
    reason: "selector-referenced-content",
  });
};
