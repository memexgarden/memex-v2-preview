import { Effect } from "effect";
import { attempt, databaseStep } from "../../core/utils/attempt";
import type { PdfLlmUsage } from "../types";
import { saveRenderedPdfCoverImageBestEffort } from "./pdf-cover-saving";
import type { OpenRouterMessage } from "~/features/open-router/types";
import { buildPdfImagePositionMetadata } from "./pdf-image-position";
import { saveExtractedPdfImageSelector } from "./pdf-image-selector";
import type {
  PdfIngestionOperationContext,
  PdfSinglePageOptions,
} from "./pdf-ingestion-logic-types";
import { openRouterChat } from "./pdf-open-router-chat";
import { toBase64, PDF_RENDER_DPI } from "./pdf-raster-images";
import { extractPageMarkdown } from "./pdf-vision-model";

type PdfPageTranscriptionDeps = Pick<
  PdfIngestionOperationContext,
  | "storage"
  | "logger"
  | "openRouter"
  | "openRouterHeaders"
  | "saveContentEntityDeps"
  | "saveContentEntityFn"
>;

/** Renders a page, stores its images and builds the request for the model. */
async function preparePage(
  deps: PdfPageTranscriptionDeps,
  {
    renderer,
    model,
    basePrompt,
    includeExtractedImages,
    contentEntityId,
    pageNumber,
    jobId,
    saveRenderedCoverImageBestEffort = (input) =>
      saveRenderedPdfCoverImageBestEffort(deps, input),
  }: PdfSinglePageOptions,
): Promise<OpenRouterMessage[]> {
  const extractionStartedAt = performance.now();
  let pagePng;
  const extractedRasters = [];
  try {
    const renderedPage = await renderer.renderPage(
      pageNumber,
      includeExtractedImages,
    );
    pagePng = renderedPage.png;
    if (pageNumber === 1 && renderedPage.cover) {
      await saveRenderedCoverImageBestEffort({
        contentEntityId,
        renderedCover: renderedPage.cover,
        jobId,
      });
    }

    if (includeExtractedImages) {
      const { positionCandidates } = renderedPage;
      if (!positionCandidates) {
        throw new Error("PDF renderer returned no image position candidates");
      }
      const images = await renderer.extractPageImages(pageNumber);

      for (let imageIndex = 0; imageIndex < images.length; imageIndex += 1) {
        const { image, imagePng } = images[imageIndex];
        const oneBasedImageIndex = imageIndex + 1;
        const position = buildPdfImagePositionMetadata({
          positionCandidates,
          image,
          imageIndex: oneBasedImageIndex,
        });

        extractedRasters.push(
          await saveExtractedPdfImageSelector(deps, {
            pdfContentEntityId: contentEntityId,
            pageNumber,
            imageIndex: oneBasedImageIndex,
            image,
            imagePng,
            position,
          }),
        );
      }
    }
  } finally {
    deps.logger.info(
      "[pdf-ingestion-runner] PDF page file extraction and saving completed",
      {
        contentEntityId,
        pageNumber,
        durationMs: performance.now() - extractionStartedAt,
      },
    );
  }

  const extractedImageBlock =
    extractedRasters.length === 0
      ? ""
      : `\n\nExtracted image references for this page:\n${extractedRasters
          .map(
            (image) => `- [ImageRef:${image.id}] storage=${image.storagePath}`,
          )
          .join(
            "\n",
          )}\n\nWhen one of these extracted images matches a visual element, put the exact [ImageRef:<id>] value, including the square brackets and prefix, in the source_ref attribute of that visual's <memex_pdf_image> marker. If there are multiple clearly separated panels, subfigures, side-by-side plots, or charts, write a separate marker for each distinct visual element.`;
  const pagePrompt = `${basePrompt}\n\nPage number: ${pageNumber}.${extractedImageBlock}`;
  const pagePngBase64 = toBase64(pagePng);

  const messageContent = [
    {
      type: "text",
      text: pagePrompt,
    },
    {
      type: "image_url",
      image_url: {
        url: `data:image/png;base64,${pagePngBase64}`,
      },
    },
  ];

  for (const extractedImage of extractedRasters) {
    messageContent.push({
      type: "text",
      text: `Extracted image ${extractedImage.id}`,
    });
    messageContent.push({
      type: "image_url",
      image_url: {
        url: extractedImage.dataUrl,
      },
    });
  }

  const extractedImageDataUrlChars = extractedRasters.reduce(
    (sum, image) => sum + image.dataUrl.length,
    0,
  );
  deps.logger.info("[pdf-ingestion-runner] PDF page OCR request stats", {
    contentEntityId,
    pageNumber,
    model,
    dpi: PDF_RENDER_DPI,
    promptChars: pagePrompt.length,
    pagePngBytes: pagePng.byteLength,
    pagePngBase64Chars: pagePngBase64.length,
    extractedImageCount: extractedRasters.length,
    extractedImageDataUrlChars,
  });

  return [{ role: "user", content: messageContent }];
}

/**
 * Reads one page. A stop ends the preparation and the model request, but the
 * answer of the model is stored first: the page is paid for by then.
 */
export function processSinglePdfPage(
  deps: PdfPageTranscriptionDeps,
  options: PdfSinglePageOptions,
): Effect.Effect<PdfLlmUsage, unknown> {
  const { contentEntityId, pageNumber } = options;
  const timed = <A>(
    work: Effect.Effect<A, unknown>,
    log: (details: Record<string, unknown>) => void,
  ) =>
    Effect.suspend(() => {
      const startedAt = performance.now();
      return Effect.ensuring(
        work,
        Effect.sync(() =>
          log({
            contentEntityId,
            pageNumber,
            durationMs: performance.now() - startedAt,
          }),
        ),
      );
    });

  return timed(
    Effect.gen(function* () {
      const messages = yield* Effect.interruptible(
        attempt(() => preparePage(deps, options)),
      );
      const response = yield* timed(
        openRouterChat(deps, {
          model: options.model,
          processingJobId:
            options.jobId ?? `pdf-page:${contentEntityId}:${pageNumber}`,
          reasoning: options.reasoning,
          messages,
        }),
        (details) =>
          deps.logger.info(
            "[pdf-ingestion-runner] PDF page OCR analysis ended",
            details,
          ),
      );
      yield* databaseStep(async () =>
        deps.storage.upsertDocumentPage({
          content_entity_id: contentEntityId,
          page_number: pageNumber,
          text: extractPageMarkdown(response.content),
        }),
      );
      return response.usage;
    }),
    (details) =>
      deps.logger.info(
        "[pdf-ingestion-runner] PDF page processing completed",
        details,
      ),
  ).pipe(Effect.uninterruptible);
}
