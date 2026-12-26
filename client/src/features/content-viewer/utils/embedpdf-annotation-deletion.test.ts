// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { deleteSelectorOfDeletedEmbedPdfAnnotation } from "./embedpdf-annotation-deletion";
import {
  createReaderContext,
  highlightAnnotation,
  PDF_ID,
  SELECTOR_ID,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";

type DeletionParams = Parameters<
  typeof deleteSelectorOfDeletedEmbedPdfAnnotation
>[0];

function setup(params: {
  contentEntities?: ContentEntity[];
  deleteSelector?: () => Promise<void>;
  recoloring?: string[];
  annotationId?: string;
}) {
  const deletes: unknown[] = [];
  const reader = createReaderContext({
    contentEntities: params.contentEntities ?? [textSelector()],
    pageInteractions: {
      deleteSelector: async (request: unknown) => {
        deletes.push(request);
        await params.deleteSelector?.();
      },
    },
  });
  reader.state.referencesByContentEntityId = {
    [PDF_ID]: {
      contentEntityIds: [{ id: SELECTOR_ID }],
      tagIds: ["tag-1"],
    },
  };
  const recolors: DeletionParams["pendingEmbedPdfTextMarkupRecolorsRef"] = {
    current: new Map(
      params.recoloring
        ? [
            [
              SELECTOR_ID,
              {
                selectorId: SELECTOR_ID,
                annotationIds: new Set(params.recoloring),
              },
            ],
          ]
        : [],
    ),
  };
  const pendingDeletes = { current: new Set<string>() };
  const remove = (id: string) =>
    deleteSelectorOfDeletedEmbedPdfAnnotation({
      annotation: highlightAnnotation({
        id,
        custom: { memexSelectorId: SELECTOR_ID },
      }),
      context: reader.context,
      pendingEmbedPdfTextMarkupRecolorsRef: recolors,
      pendingEmbedPdfSelectorDeletesRef: pendingDeletes,
    });
  return { ...reader, deletes, recolors, pendingDeletes, remove };
}

it("removes the selector at once and deletes it one time for all its annotations", async () => {
  const { state, deletes, pendingDeletes, emitted, remove } = setup({});
  remove("part-1");
  remove("part-2");
  expect(state.contentEntities).toEqual({});
  expect(deletes).toMatchObject([{ selectorContentId: SELECTOR_ID }]);
  expect(emitted).toEqual([{ type: "rerenderHighlights" }]);
  await vi.waitFor(() => expect(pendingDeletes.current.size).toBe(0));
});

it("puts the selector and its references back when the delete fails", async () => {
  const stored = textSelector();
  const { state, capturedErrors, emitted, pendingDeletes, remove } = setup({
    contentEntities: [stored],
    deleteSelector: async () => {
      throw new Error("offline");
    },
  });
  remove("part-1");
  state.referencesByContentEntityId = {};
  await vi.waitFor(() => expect(pendingDeletes.current.size).toBe(0));
  expect(state.contentEntities[SELECTOR_ID]).toBe(stored);
  expect(state.referencesByContentEntityId).toEqual({
    [PDF_ID]: {
      contentEntityIds: [{ id: SELECTOR_ID }],
      tagIds: [],
    },
  });
  expect(capturedErrors.map((event) => event.options)).toEqual([
    { context: "pdf-viewer:delete-selector", errorClass: "red" },
  ]);
  expect(emitted.map((event) => event.type)).toEqual([
    "rerenderHighlights",
    "rerenderHighlights",
    "showError",
  ]);
});

it("draws a recolored highlight again after its last annotation is gone, and keeps the selector", () => {
  const { state, deletes, recolors, emitted, remove } = setup({
    recoloring: ["part-1", "part-2"],
  });
  remove("part-1");
  expect(emitted).toEqual([]);
  remove("part-2");
  expect(emitted).toEqual([{ type: "rerenderHighlights" }]);
  expect(recolors.current.size).toBe(0);
  expect(deletes).toEqual([]);
  expect(state.contentEntities[SELECTOR_ID]).toBeDefined();
});

it("keeps the cited text of a chat citation", () => {
  const { state, deletes, remove } = setup({
    contentEntities: [
      { ...textSelector(), selector_type: "text_chunk" } as never,
    ],
  });
  remove("part-1");
  expect(deletes).toEqual([]);
  expect(state.contentEntities[SELECTOR_ID]).toBeDefined();
});
