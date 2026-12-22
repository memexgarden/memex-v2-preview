// @vitest-environment jsdom
import { expect, it } from "vitest";
import { createEmbedPdfViewerConfig } from "./embedpdf-viewer-config";

it("opens the document with Memex's zoom limits, author and hidden features", () => {
  const config = createEmbedPdfViewerConfig("blob:pdf");
  expect(config).toMatchObject({
    src: "blob:pdf",
    worker: false,
    tabBar: "never",
    disabledCategories: ["redaction", "form"],
    zoom: { minZoom: 0.25, maxZoom: 4 },
    annotations: { annotationAuthor: "Memex", autoCommit: true },
  });
  expect(config.wasmUrl).toContain("pdfium.wasm");
});
