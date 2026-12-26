// @vitest-environment jsdom
import {
  PdfAnnotationSubtype,
  type PdfErrorReason,
  Task,
  TaskStage,
} from "@embedpdf/models";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RenderCapability } from "@embedpdf/react-pdf-viewer";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  saveEmbedPdfPaintedAnnotationSelector,
  shouldConfirmEmbedPdfAnnotationBeforePersistence,
  shouldPersistEmbedPdfAnnotationEvent,
} from "./embedpdf-selector-save";
import {
  createReaderContext,
  createResolvedDocument,
  DOCUMENT_ID,
  highlightAnnotation,
  PDF_ID,
  rectangleAnnotation,
  SELECTOR_ID,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function stubDecodedImage(): void {
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 200;
      naturalHeight = 24;
      onload: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
}

const render = {
  forDocument: () => ({
    renderPageRect: () => ({
      wait: (resolve: (blob: Blob) => void) =>
        resolve(
          // jsdom's Blob has no arrayBuffer().
          Object.assign(new Blob([], { type: "image/png" }), {
            arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
          }),
        ),
    }),
  }),
} as unknown as RenderCapability;

describe("which annotation events are saved", () => {
  it("saves a committed create or update that has no stored selector", () => {
    const annotation = highlightAnnotation();
    const persists = (event: {
      type: string;
      committed?: boolean;
      annotation?: ReturnType<typeof highlightAnnotation>;
    }) => shouldPersistEmbedPdfAnnotationEvent(event);
    expect(persists({ type: "create", committed: true, annotation })).toBe(
      true,
    );
    expect(persists({ type: "update", committed: true, annotation })).toBe(
      true,
    );
    expect(persists({ type: "create", committed: false, annotation })).toBe(
      false,
    );
    expect(persists({ type: "delete", committed: true, annotation })).toBe(
      false,
    );
    expect(
      persists({
        type: "create",
        committed: true,
        annotation: highlightAnnotation({
          custom: { memexSelectorId: SELECTOR_ID },
        }),
      }),
    ).toBe(false);
  });

  it("asks before it saves a new rectangle, and text only on phones", () => {
    const confirms = (
      params: Partial<
        Parameters<typeof shouldConfirmEmbedPdfAnnotationBeforePersistence>[0]
      >,
    ) =>
      shouldConfirmEmbedPdfAnnotationBeforePersistence({
        annotation: highlightAnnotation(),
        documentId: DOCUMENT_ID,
        ...params,
      });
    expect(confirms({ annotation: rectangleAnnotation() })).toBe(true);
    expect(confirms({})).toBe(false);
    expect(confirms({ confirmTextMarkupAnnotations: true })).toBe(true);
    expect(
      confirms({
        confirmTextMarkupAnnotations: true,
        existingEntity: textSelector(),
      }),
    ).toBe(false);
    expect(
      confirms({
        confirmTextMarkupAnnotations: true,
        pendingNativeTextSelectionAction: {
          selectionId: "selection-1",
          documentId: DOCUMENT_ID,
        },
      }),
    ).toBe(false);
  });
});

describe("saving a painted annotation", () => {
  it("saves a text highlight with its quote and caches the stored selector", async () => {
    const saves: Array<Record<string, unknown>> = [];
    const { context, state } = createReaderContext({
      pageInteractions: {
        saveContentEntity: async (params: { data: ContentEntity }) => {
          saves.push(params);
          return { ...params.data, updated_at: 99 };
        },
      },
    });
    const selector = await saveEmbedPdfPaintedAnnotationSelector({
      annotation: highlightAnnotation({ strokeColor: "#A7E8FF" }),
      render: null,
      documentId: DOCUMENT_ID,
      context,
      resolvedDocument: createResolvedDocument(),
      text: "Attention is all you need",
    });
    expect(selector).toMatchObject({
      id: SELECTOR_ID,
      selector_type: "text_selector",
      target_id: PDF_ID,
      quote: "Attention is all you need",
      page_number: 3,
      color: 3,
      updated_at: 99,
    });
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ sourceContentId: PDF_ID });
    expect(state.contentEntities[SELECTOR_ID]).toBe(selector);
    expect(
      state.referencesByContentEntityId[PDF_ID]?.contentEntityIds.map(
        (reference) => reference.id,
      ),
    ).toEqual([SELECTOR_ID]);
  });

  it("updates the selector that is already stored for the annotation", async () => {
    const updates: unknown[] = [];
    const { context } = createReaderContext({
      contentEntities: [textSelector()],
      pageInteractions: {
        updateSelector: async (params: { selector: { id: string } }) => {
          updates.push(params);
        },
      },
    });
    await saveEmbedPdfPaintedAnnotationSelector({
      annotation: highlightAnnotation(),
      render: null,
      documentId: DOCUMENT_ID,
      context,
      resolvedDocument: createResolvedDocument(),
    });
    expect(updates).toMatchObject([
      {
        selector: { id: SELECTOR_ID },
        changedFields: ["position", "page_number"],
      },
    ]);
  });

  it.each([
    {
      annotation: rectangleAnnotation(),
      fields: ["position", "pageStart", "pageEnd", "image_id"],
    },
    {
      annotation: highlightAnnotation({
        type: PdfAnnotationSubtype.INK,
        inkList: [
          {
            points: [
              { x: 10, y: 20 },
              { x: 30, y: 32 },
            ],
          },
        ],
        strokeWidth: 2,
      }),
      fields: ["position", "pageStart", "pageEnd", "drawing"],
    },
  ])(
    "saves only the geometry and an explicit color for $fields",
    async ({ annotation, fields }) => {
      stubDecodedImage();
      const updates: unknown[] = [];
      const { context } = createReaderContext({
        pageInteractions: {
          saveContentEntity: async ({ data }: { data: ContentEntity }) => data,
          updateSelector: async (params: unknown) => {
            updates.push(params);
          },
        },
      });
      const params = {
        annotation,
        render,
        documentId: DOCUMENT_ID,
        context,
        resolvedDocument: createResolvedDocument(),
      };
      await saveEmbedPdfPaintedAnnotationSelector(params);
      await saveEmbedPdfPaintedAnnotationSelector(params);
      await saveEmbedPdfPaintedAnnotationSelector({
        ...params,
        getAppearancePatch: () => ({ color: "#A7FBB2" }),
      });
      expect(updates).toMatchObject([
        { changedFields: fields },
        { changedFields: [...fields, "color"], selector: { color: 2 } },
      ]);
    },
  );

  it("stages the image of a rectangle and shows a staging failure without losing the selector", async () => {
    stubDecodedImage();
    const { context, capturedErrors, emitted } = createReaderContext({
      uploadImage: async () => {
        throw new Error("quota exceeded");
      },
      pageInteractions: {
        saveContentEntity: async (params: { data: ContentEntity }) =>
          params.data,
      },
    });
    const selector = await saveEmbedPdfPaintedAnnotationSelector({
      annotation: rectangleAnnotation(),
      render,
      documentId: DOCUMENT_ID,
      context,
      resolvedDocument: createResolvedDocument(),
    });
    expect(selector).toMatchObject({
      selector_type: "image",
      pageStart: 3,
      pageEnd: 3,
    });
    expect(capturedErrors.map((event) => event.options)).toEqual([
      { context: "pdf-viewer:upload-image", errorClass: "red" },
    ]);
    expect(emitted.map((event) => event.type)).toEqual(["showError"]);
  });

  it("stops the image of a rectangle that takes too long", async () => {
    vi.useFakeTimers();
    const image = new Task<Blob, PdfErrorReason>();
    const { context, state } = createReaderContext();
    const saving = saveEmbedPdfPaintedAnnotationSelector({
      annotation: rectangleAnnotation(),
      render: {
        forDocument: () => ({ renderPageRect: () => image }),
      } as unknown as RenderCapability,
      documentId: DOCUMENT_ID,
      context,
      resolvedDocument: createResolvedDocument(),
    });
    const failure = expect(saving).rejects.toThrow(
      "Failed to render PDF rectangle image",
    );
    await vi.advanceTimersByTimeAsync(5_000);
    await failure;
    expect(image.state.stage).toBe(TaskStage.Aborted);
    expect(state.contentEntities).toEqual({});
  });

  it("removes the optimistic rectangle when the selector is not saved", async () => {
    stubDecodedImage();
    const cachedDuringSave: string[] = [];
    const reader = createReaderContext({
      pageInteractions: {
        saveContentEntity: async () => {
          cachedDuringSave.push(...Object.keys(reader.state.contentEntities));
          throw new Error("offline");
        },
      },
    });
    await expect(
      saveEmbedPdfPaintedAnnotationSelector({
        annotation: rectangleAnnotation(),
        render,
        documentId: DOCUMENT_ID,
        context: reader.context,
        resolvedDocument: createResolvedDocument(),
      }),
    ).rejects.toThrow("offline");
    expect(cachedDuringSave).toHaveLength(2);
    expect(reader.state.contentEntities).toEqual({});
  });

  it("applies the color that was chosen while the save waited", async () => {
    const { context } = createReaderContext();
    const selector = await saveEmbedPdfPaintedAnnotationSelector({
      annotation: highlightAnnotation(),
      render: null,
      documentId: DOCUMENT_ID,
      context,
      resolvedDocument: createResolvedDocument(),
      skipPersistence: true,
      getAppearancePatch: () => ({
        color: "#A7FBB2",
        textMarkupStyle: "underline",
      }),
    });
    expect(selector).toMatchObject({
      color: 2,
      position: { pdfMarkupType: "underline" },
    });
  });
});
