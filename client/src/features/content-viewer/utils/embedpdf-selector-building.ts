import type { Selector } from "@/features/annotations/types";
import type {
  DrawingSelectorEntity,
  ImageContentEntity,
  ImageSelectorEntity,
  PdfDrawingStroke,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { PdfAnnotationObject } from "@embedpdf/models";
import type { RenderCapability } from "@embedpdf/react-pdf-viewer";
import { Effect } from "effect";
import {
  isUuidString,
  mapImageContentIdDeterministic,
} from "@app/common/features/core/utils/content/content-id-policy";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type {
  PdfDocumentRendererProps,
  PdfRendererContext,
} from "./pdf-renderer-types";
import {
  type EmbedPdfImageSnapshot,
  renderEmbedPdfAreaSnapshot,
} from "./pdf-area-snapshot";
import { getAnnotationMemexSelectorId } from "./embedpdf-selector-ids";
import {
  getPdfExternalId,
  nativeAnnotationToSelectors,
} from "./embedpdf-annotations";
import { getPdfAnnotationColorId } from "./pdf-highlight-colors";
import { getPdfAnnotationText } from "./embedpdf-annotation-text";
import {
  getPdfTextMarkupType,
  isTextMarkupAnnotation,
} from "./embedpdf-annotation-kinds";

export function getPdfAnnotationSelectorIdForPersistence(
  annotation: PdfAnnotationObject,
): string {
  const memexSelectorId = getAnnotationMemexSelectorId(annotation);
  if (memexSelectorId) {
    return memexSelectorId;
  }

  if (isUuidString(annotation.id)) {
    return annotation.id;
  }

  return generateUUID();
}

function getInkStrokesFromSelectors(selectors: Selector[]): PdfDrawingStroke[] {
  return selectors.flatMap((selector) => {
    if (selector.type !== "InkSelector") {
      return [];
    }
    return selector.strokes.map((stroke) => ({
      points: stroke.points,
      width: stroke.width,
    }));
  });
}

function getInkOpacityFromSelectors(selectors: Selector[]): number | undefined {
  const inkSelector = selectors.find(
    (selector): selector is Extract<Selector, { type: "InkSelector" }> =>
      selector.type === "InkSelector",
  );
  return typeof inkSelector?.opacity === "number"
    ? inkSelector.opacity
    : undefined;
}

export function buildImageSelectorFromEmbedPdfRectangle(params: {
  annotation: PdfAnnotationObject;
  render: RenderCapability;
  documentId: string;
  context: Pick<PdfRendererContext, "globalLogic">;
  resolvedDocument: PdfDocumentRendererProps["resolvedDocument"];
  targetContentId: string;
  selectors: Selector[];
}): Effect.Effect<
  {
    selector: ImageSelectorEntity & { image_id: string };
    imageEntity: ImageContentEntity;
    snapshot: EmbedPdfImageSnapshot;
  },
  unknown
> {
  return Effect.gen(function* () {
    const snapshot = yield* renderEmbedPdfAreaSnapshot({
      render: params.render,
      documentId: params.documentId,
      pageIndex: params.annotation.pageIndex,
      rect: params.annotation.rect,
    });
    if (!snapshot) {
      return yield* Effect.fail(
        new Error("Failed to render PDF rectangle image"),
      );
    }

    const imageId = yield* Effect.tryPromise({
      try: () =>
        mapImageContentIdDeterministic({
          bytesBase64: snapshot.bytesBase64,
        }),
      catch: (error) => error,
    });
    const now = Date.now();
    const selector: ImageSelectorEntity & { image_id: string } = {
      id: getPdfAnnotationSelectorIdForPersistence(params.annotation),
      target_id: params.targetContentId,
      type: "selector",
      selector_type: "image",
      external_id: getPdfExternalId(params.resolvedDocument.entity),
      color: getPdfAnnotationColorId({
        annotation: params.annotation,
        context: params.context,
      }),
      description: `PDF rectangle on page ${params.annotation.pageIndex + 1}`,
      asset_type: "embedpdf_rectangle_region",
      image_id: imageId,
      pageStart: params.annotation.pageIndex + 1,
      pageEnd: params.annotation.pageIndex + 1,
      position: {
        selectors: params.selectors,
      },
      created_at: now,
      updated_at: now,
    };
    const imageEntity: ImageContentEntity = {
      id: imageId,
      type: "image",
      source_url: snapshot.dataUrl,
      description: "",
      created_at: now,
      updated_at: now,
    };

    return { selector, imageEntity, snapshot };
  });
}

export function buildDrawingSelectorFromEmbedPdfAnnotation(params: {
  annotation: PdfAnnotationObject;
  context: Pick<PdfRendererContext, "globalLogic">;
  resolvedDocument: PdfDocumentRendererProps["resolvedDocument"];
  targetContentId: string;
  selectors: Selector[];
}): DrawingSelectorEntity {
  const now = Date.now();
  return {
    id: getPdfAnnotationSelectorIdForPersistence(params.annotation),
    target_id: params.targetContentId,
    type: "selector",
    selector_type: "drawing",
    external_id: getPdfExternalId(params.resolvedDocument.entity),
    color: getPdfAnnotationColorId({
      annotation: params.annotation,
      context: params.context,
    }),
    description: `PDF drawing on page ${params.annotation.pageIndex + 1}`,
    pageStart: params.annotation.pageIndex + 1,
    pageEnd: params.annotation.pageIndex + 1,
    drawing: {
      opacity:
        getInkOpacityFromSelectors(params.selectors) ??
        ("opacity" in params.annotation &&
        typeof params.annotation.opacity === "number"
          ? params.annotation.opacity
          : 1),
      strokes: getInkStrokesFromSelectors(params.selectors),
    },
    position: {
      selectors: params.selectors,
    },
    created_at: now,
    updated_at: now,
  };
}

function buildTextSelectorFromEmbedPdfAnnotation(params: {
  annotation: PdfAnnotationObject;
  context: Pick<PdfRendererContext, "globalLogic">;
  resolvedDocument: PdfDocumentRendererProps["resolvedDocument"];
  targetContentId: string;
  selectors: Selector[];
  text?: string;
}): TextSelectorEntity {
  const now = Date.now();
  const quote = params.text ?? getPdfAnnotationText(params.annotation);
  return {
    id: getPdfAnnotationSelectorIdForPersistence(params.annotation),
    target_id: params.targetContentId,
    type: "selector",
    selector_type: "text_selector",
    external_id: getPdfExternalId(params.resolvedDocument.entity),
    color: getPdfAnnotationColorId({
      annotation: params.annotation,
      context: params.context,
    }),
    quote,
    page_number: params.annotation.pageIndex + 1,
    position: {
      selectors: params.selectors,
      pdfMarkupType: getPdfTextMarkupType(params.annotation),
    },
    created_at: now,
    updated_at: now,
  };
}

export function buildTextSelectorFromEmbedPdfAnnotations(params: {
  annotations: PdfAnnotationObject[];
  context: Pick<PdfRendererContext, "globalLogic">;
  resolvedDocument: PdfDocumentRendererProps["resolvedDocument"];
  targetContentId: string;
  text?: string;
}): TextSelectorEntity {
  const primaryAnnotation = params.annotations[0];
  if (!primaryAnnotation) {
    throw new Error("No EmbedPDF annotations supplied");
  }

  const regions = params.annotations.flatMap((annotation) =>
    isTextMarkupAnnotation(annotation)
      ? [
          {
            ...nativeAnnotationToSelectors(annotation).find(
              (selector) => selector.type === "TextRegionSelector",
            ),
          },
        ].filter(
          (
            selector,
          ): selector is Extract<
            ReturnType<typeof nativeAnnotationToSelectors>[number],
            { type: "TextRegionSelector" }
          > => selector?.type === "TextRegionSelector",
        )
      : [],
  );
  const selectors = [
    ...(params.text
      ? [
          {
            type: "TextQuoteSelector" as const,
            exact: params.text,
          },
        ]
      : []),
    {
      type: "PageSelector" as const,
      index: primaryAnnotation.pageIndex,
    },
    ...(regions.length > 0
      ? [
          {
            type: "TextRegionSelector" as const,
            regions: regions.flatMap((selector) => selector.regions),
          },
        ]
      : []),
  ];
  const now = Date.now();
  const quote =
    params.text ||
    params.annotations
      .map((annotation) => getPdfAnnotationText(annotation))
      .find((text) => text.length > 0) ||
    "";
  const selectorId =
    getPdfAnnotationSelectorIdForPersistence(primaryAnnotation);

  return {
    id: selectorId,
    target_id: params.targetContentId,
    type: "selector",
    selector_type: "text_selector",
    external_id: getPdfExternalId(params.resolvedDocument.entity),
    color: getPdfAnnotationColorId({
      annotation: primaryAnnotation,
      context: params.context,
    }),
    quote,
    page_number: primaryAnnotation.pageIndex + 1,
    position: {
      selectors,
      pdfMarkupType: getPdfTextMarkupType(primaryAnnotation),
    },
    created_at: now,
    updated_at: now,
  };
}
