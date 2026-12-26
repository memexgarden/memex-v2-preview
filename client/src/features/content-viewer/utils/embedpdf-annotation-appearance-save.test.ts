// @vitest-environment jsdom
import { expect, it } from "vitest";
import { persistSelectedEmbedPdfAnnotationAppearance } from "./embedpdf-annotation-appearance-save";
import {
  createAnnotationScope,
  createReaderContext,
  DOCUMENT_ID,
  highlightAnnotation,
  SELECTOR_ID,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";

type PersistParams = Parameters<
  typeof persistSelectedEmbedPdfAnnotationAppearance
>[0];

function persist(
  params: Pick<PersistParams, "context" | "patch"> & Partial<PersistParams>,
) {
  const pendingAnnotationAppearancePatchesRef: PersistParams["pendingAnnotationAppearancePatchesRef"] =
    { current: new Map() };
  const done = persistSelectedEmbedPdfAnnotationAppearance({
    annotations: [highlightAnnotation()],
    documentId: DOCUMENT_ID,
    nativeAnnotationSavePromisesRef: { current: new Map() },
    pendingAnnotationAppearancePatchesRef,
    ...params,
  });
  return { done, pending: pendingAnnotationAppearancePatchesRef.current };
}

it("stores a new color and markup style on the saved selector", async () => {
  const updates: unknown[] = [];
  const { context, state } = createReaderContext({
    contentEntities: [textSelector()],
    pageInteractions: {
      updateSelector: async (params: { selector: unknown }) => {
        updates.push(params.selector);
      },
    },
  });
  const { done, pending } = persist({
    context,
    patch: { color: "#A7E8FF", textMarkupStyle: "underline" },
  });
  await done;
  expect(updates).toHaveLength(1);
  expect(updates[0]).toMatchObject({
    id: SELECTOR_ID,
    color: 3,
    position: { pdfMarkupType: "underline" },
  });
  expect(state.contentEntities[SELECTOR_ID]).toBe(updates[0]);
  expect(pending.size).toBe(0);
});

it.each([
  { patch: { color: "#A7E8FF" }, fields: ["color"] },
  { patch: { textMarkupStyle: "underline" as const }, fields: ["position"] },
  {
    patch: { color: "#A7E8FF", textMarkupStyle: "underline" as const },
    fields: ["color", "position"],
  },
])("limits a PDF appearance save to $fields", async ({ patch, fields }) => {
  const updates: unknown[] = [];
  const { context } = createReaderContext({
    contentEntities: [textSelector()],
    pageInteractions: {
      updateSelector: async (params: unknown) => {
        updates.push(params);
      },
    },
  });
  await persist({ context, patch }).done;
  expect(updates).toMatchObject([{ changedFields: fields }]);
});

it("keeps the change for an annotation whose selector is not saved yet", async () => {
  const { context } = createReaderContext();
  const { done, pending } = persist({ context, patch: { color: "#A7E8FF" } });
  await done;
  expect([...pending]).toEqual([
    [`${DOCUMENT_ID}:${SELECTOR_ID}`, { color: "#A7E8FF" }],
  ]);
});

it("restores the stored color in the cache and in the PDF when the save fails", async () => {
  const stored = textSelector();
  const document = createAnnotationScope([
    highlightAnnotation({ color: "#A7E8FF", strokeColor: "#A7E8FF" }),
  ]);
  const { context, state } = createReaderContext({
    contentEntities: [stored],
    pageInteractions: {
      updateSelector: async () => {
        throw new Error("offline");
      },
    },
  });
  const { done } = persist({
    context,
    patch: { color: "#A7E8FF" },
    annotationScope: document.scope,
  });
  await expect(done).rejects.toThrow("Failed to update PDF annotations");
  expect(state.contentEntities[SELECTOR_ID]).toBe(stored);
  expect(document.annotation(SELECTOR_ID)).toMatchObject({
    color: "#FDFF95",
    strokeColor: "#FDFF95",
  });
});

it("does not undo a newer change when an older save fails", async () => {
  const document = createAnnotationScope([highlightAnnotation()]);
  const newer = textSelector({ color: 4 });
  const reader = createReaderContext({
    contentEntities: [textSelector()],
    pageInteractions: {
      updateSelector: async () => {
        reader.context.globalLogic.addContentEntitiesToCache([newer]);
        document.scope.updateAnnotations([
          { pageIndex: 2, id: SELECTOR_ID, patch: { color: "#FFB7F2" } },
        ] as Parameters<typeof document.scope.updateAnnotations>[0]);
        throw new Error("offline");
      },
    },
  });
  const { done } = persist({
    context: reader.context,
    patch: { color: "#A7E8FF" },
    annotationScope: document.scope,
  });
  await expect(done).rejects.toThrow();
  expect(reader.state.contentEntities[SELECTOR_ID]).toBe(newer);
  expect(document.annotation(SELECTOR_ID).color).toBe("#FFB7F2");
});
