import { Effect } from "effect";
import { attempt, attemptSync, databaseStep } from "../../core/utils/attempt";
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

/** Runs a step and logs how long it took, however it ended. */
function timed<A>(
  work: Effect.Effect<A, unknown>,
  log: (details: { durationMs: number }) => void,
) {
  return Effect.suspend(() => {
    const startedAt = performance.now();
    return Effect.ensuring(
      work,
      Effect.sync(() => log({ durationMs: performance.now() - startedAt })),
    );
  });
}

/** Renders a page and stores its images. A stop waits for a started store. */
function extractPageFiles(
  deps: PdfPageTranscriptionDeps,
  {
    renderer,
    includeExtractedImages,
    contentEntityId,
    pageNumber,
    jobId,
    saveRenderedCoverImageBestEffort = (input) =>
      saveRenderedPdfCoverImageBestEffort(deps, input),
  }: PdfSinglePageOptions,
) {
  return Effect.gen(function* () {
    const {
      png: pagePng,
      cover,
      positionCandidates,
    } = yield* attempt(() =>
      renderer.renderPage(pageNumber, includeExtractedImages),
    );
    if (pageNumber === 1 && cover) {
      yield* Effect.uninterruptible(
        attempt(() =>
          saveRenderedCoverImageBestEffort({
            contentEntityId,
            renderedCover: cover,
            jobId,
          }),
        ),
      );
    }
    if (!includeExtractedImages) return { pagePng, extractedImages: [] };

    if (!positionCandidates) {
      return yield* Effect.fail(
        new Error("PDF renderer returned no image position candidates"),
      );
    }
    const images = yield* attempt(() => renderer.extractPageImages(pageNumber));
    const extractedImages = yield* Effect.forEach(
      images,
      ({ image, imagePng }, index) =>
        Effect.uninterruptible(
          attempt(async () => {
            const imageIndex = index + 1;
            return saveExtractedPdfImageSelector(deps, {
              pdfContentEntityId: contentEntityId,
              pageNumber,
              imageIndex,
              image,
              imagePng,
              position: buildPdfImagePositionMetadata({
                positionCandidates,
                image,
                imageIndex,
              }),
            });
          }),
        ),
    );
    return { pagePng, extractedImages };
  });
}

type PageFiles = Effect.Success<ReturnType<typeof extractPageFiles>>;

function buildPageMessages(
  deps: Pick<PdfPageTranscriptionDeps, "logger">,
  { model, basePrompt, contentEntityId, pageNumber }: PdfSinglePageOptions,
  { pagePng, extractedImages }: PageFiles,
): OpenRouterMessage[] {
  const extractedImageBlock =
    extractedImages.length === 0
      ? ""
      : `\n\nExtracted image references for this page:\n${extractedImages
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

  for (const extractedImage of extractedImages) {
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

  const extractedImageDataUrlChars = extractedImages.reduce(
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
    extractedImageCount: extractedImages.length,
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
  const page = { contentEntityId, pageNumber };
  return timed(
    Effect.gen(function* () {
      const files = yield* Effect.interruptible(
        timed(extractPageFiles(deps, options), (details) =>
          deps.logger.info(
            "[pdf-ingestion-runner] PDF page file extraction and saving completed",
            { ...page, ...details },
          ),
        ),
      );
      const messages = yield* attemptSync(() =>
        buildPageMessages(deps, options, files),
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
            { ...page, ...details },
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
      deps.logger.info("[pdf-ingestion-runner] PDF page processing completed", {
        ...page,
        ...details,
      }),
  ).pipe(Effect.uninterruptible);
}
