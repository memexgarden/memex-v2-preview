export const DEFAULT_PDF_VISION_MODEL = "qwen/qwen3.5-flash-02-23";

const DEFAULT_PDF_VISION_MODEL_FALLBACK = "qwen/qwen3.6-35b-a3b";

export const DEFAULT_PDF_VISION_PROMPT = [
  "Transcribe this PDF page verbatim in markdown. Preserve equations, tables, and structure.",
  "For each non-text visual element such as a figure, diagram, chart, photo, or extracted raster image, insert a standalone image marker block exactly where the visual appears in reading order.",
  "Treat clearly separated panels, subfigures, side-by-side plots, or multiple charts inside one figure as separate visual elements with separate marker blocks, even when they share one caption. Do not merge distinct graphs into one marker just because they appear next to each other.",
  "For chart and graph markers, include the visible title, axis labels, units, legend entries, plotted series or distribution shape, and important numeric annotations when readable.",
  "Use this exact marker format, with the index starting at 1 for this page and increasing by 1 for each visual element:",
  '<memex_pdf_image index="1" type="figure|diagram|chart|photo|table|other" source_ref="none">',
  "Concise textual representation of the visual, including any visible labels, legends, axes, and important text.",
  "</memex_pdf_image>",
  'Replace the sample index and type with the correct values. If an extracted image reference ID is provided for the visual, replace source_ref with that exact [ImageRef:<id>] including the square brackets and prefix; otherwise keep source_ref="none". Do not use markdown image syntax. If a page has no visual elements, do not include any image marker blocks.',
].join("\n");

export function createPdfOpenRouterChatModelConfig(model: string) {
  const primary = String(model ?? "").trim();
  return {
    primary,
    fallback:
      primary === DEFAULT_PDF_VISION_MODEL
        ? DEFAULT_PDF_VISION_MODEL_FALLBACK
        : primary,
  };
}

export function extractPageMarkdown(content: string) {
  const trimmed = (content ?? "").trim();
  return trimmed.length > 0 ? trimmed : "_Empty model response._";
}

export function normalizeOpenRouterMessageContent(content: unknown) {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .map((entry) => {
      if (!entry || typeof entry !== "object") {
        return "";
      }
      if (
        "type" in entry &&
        entry.type === "text" &&
        "text" in entry &&
        typeof entry.text === "string"
      ) {
        return entry.text;
      }
      return "";
    })
    .join("\n")
    .trim();
}
