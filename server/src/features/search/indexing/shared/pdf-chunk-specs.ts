import { resolvePdfImageSelectorContentIdFromSourceRef } from "~/features/core/utils/image-url";
import { buildPdfDocumentChunks } from "./build-pdf-document-chunks";
import type { SelectorChunkSpec } from "./selector-chunks";
import {
  normalizeChunkText,
  buildTextSelectorChunkSeeds,
  buildTitleChunkSeeds,
} from "./canonical-chunk-seeds";

const MAX_PDF_CHUNK_CHARS = 3000;

const PDF_IMAGE_MARKER_REGEX =
  /<memex_pdf_image\b([^>]*)>([\s\S]*?)<\/memex_pdf_image>/gi;

const PDF_IMAGE_MARKER_ATTRIBUTE_REGEX =
  /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

type ExtractedPdfImageMarker = {
  pageNumber: number;
  imageIndex: number;
  visualType: string;
  sourceRef: string;
  text: string;
};

function buildPdfImageMarkerMetadata(marker: ExtractedPdfImageMarker): {
  pageStart: number;
  pageEnd: number;
  media_index: number;
  visual_type: string;
  source_ref: string;
  image_description_source: "extracted_pdf_image" | "ocr_page_render";
} {
  const assetId = resolvePdfImageSelectorContentIdFromSourceRef({
    sourceRef: marker.sourceRef,
  });

  return {
    pageStart: marker.pageNumber,
    pageEnd: marker.pageNumber,
    media_index: marker.imageIndex,
    visual_type: marker.visualType,
    source_ref: marker.sourceRef,
    image_description_source: assetId
      ? "extracted_pdf_image"
      : "ocr_page_render",
  };
}

function parsePdfImageMarkerAttributes(rawAttributes: string): {
  index?: number;
  type?: string;
  sourceRef?: string;
} {
  const attrs: Record<string, string> = {};
  for (const match of rawAttributes.matchAll(
    PDF_IMAGE_MARKER_ATTRIBUTE_REGEX,
  )) {
    attrs[match[1]] = (match[2] ?? match[3] ?? "").trim();
  }

  const parsedIndex = Number.parseInt(attrs.index ?? "", 10);

  return {
    ...(Number.isFinite(parsedIndex) && parsedIndex > 0
      ? { index: parsedIndex }
      : {}),
    ...(attrs.type ? { type: attrs.type } : {}),
    ...(attrs.source_ref ? { sourceRef: attrs.source_ref } : {}),
  };
}

function extractPdfImageMarkersFromPage(params: {
  pageNumber: number;
  text: string;
}): {
  text: string;
  imageMarkers: ExtractedPdfImageMarker[];
} {
  const imageMarkers: ExtractedPdfImageMarker[] = [];
  const text = params.text.replace(
    PDF_IMAGE_MARKER_REGEX,
    (_fullMatch, rawAttributes: string, rawBody: string) => {
      const markerText = normalizeChunkText(rawBody);
      if (markerText.length === 0) {
        return "\n\n";
      }

      const attrs = parsePdfImageMarkerAttributes(rawAttributes);
      imageMarkers.push({
        pageNumber: params.pageNumber,
        imageIndex: attrs.index ?? imageMarkers.length + 1,
        visualType: attrs.type ?? "other",
        sourceRef: attrs.sourceRef ?? "none",
        text: markerText,
      });

      return "\n\n";
    },
  );

  return {
    text,
    imageMarkers,
  };
}

export function buildPdfChunkSpecs(params: {
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  const rawPages = Array.isArray(params.row.pages)
    ? (params.row.pages as Array<{
        pageNumber?: unknown;
        text?: unknown;
      }>)
    : [];
  const pagesWithImageMarkers = rawPages.map((page) => {
    const pageNumber =
      typeof page.pageNumber === "number"
        ? page.pageNumber
        : Number(page.pageNumber) || 0;
    const extracted = extractPdfImageMarkersFromPage({
      pageNumber,
      text: typeof page.text === "string" ? page.text : "",
    });

    return {
      pageNumber,
      text: extracted.text,
      imageMarkers: extracted.imageMarkers,
    };
  });
  const pdfChunks = buildPdfDocumentChunks({
    pages: pagesWithImageMarkers.map((page) => ({
      pageNumber: page.pageNumber,
      text: page.text,
    })),
  });
  const imageMarkersByPageNumber = new Map<number, ExtractedPdfImageMarker[]>();
  for (const page of pagesWithImageMarkers) {
    if (page.imageMarkers.length === 0) {
      continue;
    }

    imageMarkersByPageNumber.set(page.pageNumber, page.imageMarkers);
  }

  const abstractText =
    typeof params.row.abstract === "string"
      ? normalizeChunkText(params.row.abstract)
      : "";
  const emittedImageMarkers = new Set<ExtractedPdfImageMarker>();
  const pdfChunkAndImageItems = pdfChunks.flatMap((chunk, index) => {
    const chunkPageNumbers = Array.from(
      { length: chunk.pageEnd - chunk.pageStart + 1 },
      (_unused, offset) => chunk.pageStart + offset,
    );
    const imageMarkers = Array.from(chunkPageNumbers)
      .flatMap((pageNumber) => imageMarkersByPageNumber.get(pageNumber) ?? [])
      .filter((marker) => {
        if (emittedImageMarkers.has(marker)) {
          return false;
        }

        emittedImageMarkers.add(marker);
        return true;
      });

    return [
      {
        chunkRole: "chunk" as const,
        fieldKey: "pdfChunk",
        text: chunk.text.slice(0, MAX_PDF_CHUNK_CHARS),
        index,
        metadata: {
          pageStart: chunk.pageStart,
          pageEnd: chunk.pageEnd,
          charCount: chunk.charCount,
          tokenEstimate: chunk.tokenEstimate,
        },
      },
      ...imageMarkers.map((marker) => ({
        chunkRole: "imageDescription" as const,
        fieldKey: "pdfImageDescription",
        itemKey: `page-${marker.pageNumber}-image-${marker.imageIndex}`,
        text: marker.text,
        selectorType: "image_description" as const,
        metadata: buildPdfImageMarkerMetadata(marker),
      })),
    ];
  });
  const coveredTextChunkPageNumbers = new Set(
    pdfChunks.flatMap((chunk) =>
      Array.from(
        { length: chunk.pageEnd - chunk.pageStart + 1 },
        (_unused, offset) => chunk.pageStart + offset,
      ),
    ),
  );
  const imageOnlyPageItems = pagesWithImageMarkers
    .filter((page) => !coveredTextChunkPageNumbers.has(page.pageNumber))
    .flatMap((page) =>
      page.imageMarkers
        .filter((marker) => {
          if (emittedImageMarkers.has(marker)) {
            return false;
          }

          emittedImageMarkers.add(marker);
          return true;
        })
        .map((marker) => ({
          chunkRole: "imageDescription" as const,
          fieldKey: "pdfImageDescription",
          itemKey: `page-${marker.pageNumber}-image-${marker.imageIndex}`,
          text: marker.text,
          selectorType: "image_description" as const,
          metadata: buildPdfImageMarkerMetadata(marker),
        })),
    );

  return buildTextSelectorChunkSeeds({
    items: [
      ...buildTitleChunkSeeds(params.row),
      ...(abstractText
        ? [
            {
              chunkRole: "summary" as const,
              fieldKey: "abstract",
              text: abstractText,
              selectorType: "summary" as const,
            },
          ]
        : []),
      ...pdfChunkAndImageItems,
      ...imageOnlyPageItems,
    ],
  });
}
