// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { createEmbedPdfMemexSelectionCommands } from "./embedpdf-selection-commands";
import { getSelectedEmbedPdfSelectorColorTarget } from "./embedpdf-selected-annotation";
import {
  createAnnotationScope,
  createReaderContext,
  createRegistry,
  createResolvedDocument,
  DOCUMENT_ID,
  highlightAnnotation,
  note,
  OTHER_SELECTOR_ID,
  rect,
  SELECTOR_ID,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";

type CommandParams = Parameters<typeof createEmbedPdfMemexSelectionCommands>[0];

function setup(params: {
  contentEntities?: ContentEntity[];
  annotationSelected?: boolean;
  textSelected?: boolean;
  shiftKey?: boolean;
  confirm?: boolean | Promise<boolean>;
}) {
  const document = createAnnotationScope(
    params.annotationSelected ? [highlightAnnotation()] : [],
    params.annotationSelected ? [SELECTOR_ID] : [],
  );
  const reader = createReaderContext({
    contentEntities: params.contentEntities,
  });
  const questions: string[] = [];
  const pendingNativePdfTextSelectionActionRef: CommandParams["pendingNativePdfTextSelectionActionRef"] =
    { current: null };
  let styleMenuRequests = 0;
  const commands = createEmbedPdfMemexSelectionCommands({
    confirmAction: async (message: string) => {
      questions.push(message);
      return params.confirm ?? true;
    },
    registry: createRegistry({
      annotation: {
        forDocument: () => document.scope,
        getTool: () => ({ defaults: { type: 9 } }),
        setActiveTool: () => undefined,
      },
      selection: {
        forDocument: () => ({
          getFormattedSelection: () =>
            params.textSelected
              ? [
                  {
                    pageIndex: 0,
                    rect: rect(0, 0, 5, 5),
                    segmentRects: [rect(0, 0, 5, 5)],
                  },
                ]
              : [],
          clear: () => undefined,
        }),
      },
    }),
    containerRef: { current: null },
    context: reader.context,
    resolvedDocument: createResolvedDocument(),
    activeSelectionRef: {
      current: params.textSelected
        ? { selectionId: "selection-1", documentId: DOCUMENT_ID }
        : null,
    },
    latestSelectionRef: {
      current: params.textSelected
        ? ({
            documentId: DOCUMENT_ID,
            data: { selectedText: "Attention", formattedSelection: [] },
          } as unknown as CommandParams["latestSelectionRef"]["current"])
        : null,
    },
    pendingNativePdfTextSelectionActionRef,
    nativeAnnotationSavePromisesRef: { current: new Map() },
    onPdfAnnotationStyleMenuRequested: () => {
      styleMenuRequests += 1;
    },
    getShiftKeyDown: () => params.shiftKey === true,
  });
  const command = (name: string) =>
    commands.find((entry) => entry.id === `memex:selection:${name}`)!;
  type CommandContext = Parameters<
    NonNullable<(typeof commands)[0]["action"]>
  >[0];
  const commandContext = { documentId: DOCUMENT_ID } as CommandContext;
  return {
    document,
    reader,
    questions,
    pendingAction: pendingNativePdfTextSelectionActionRef,
    styleMenuRequests: () => styleMenuRequests,
    run: (name: string) => command(name).action?.(commandContext),
    visible: () =>
      commands
        .filter((entry) =>
          (entry.visible as unknown as (context: CommandContext) => boolean)(
            commandContext,
          ),
        )
        .map((entry) => entry.label),
  };
}

it("offers the actions that fit the selection", () => {
  expect(setup({}).visible()).toEqual([]);
  expect(setup({ textSelected: true }).visible()).toEqual([
    "Highlight",
    "Note",
    "Ask",
    "Style",
  ]);
  expect(
    setup({
      annotationSelected: true,
      contentEntities: [textSelector()],
    }).visible(),
  ).toEqual(["Note", "Ask", "Style"]);
  expect(
    setup({
      annotationSelected: true,
      contentEntities: [
        textSelector(),
        note({ id: "note-1", referencedIds: [SELECTOR_ID] }),
      ],
    }).visible(),
  ).toEqual(["Note", "Ask", "Style", "Delete"]);
});

it("highlights selected text and keeps what to open after the save", () => {
  const highlight = setup({ textSelected: true });
  highlight.run("highlight");
  expect(highlight.document.ids()).toHaveLength(1);
  expect(highlight.pendingAction.current).toBeNull();

  const written = setup({ textSelected: true, shiftKey: true });
  written.run("note");
  expect(written.document.ids()).toHaveLength(1);
  expect(written.pendingAction.current).toEqual({
    selectionId: "selection-1",
    documentId: DOCUMENT_ID,
    openEditor: true,
    shiftKey: true,
  });

  const asked = setup({ textSelected: true });
  asked.run("ai");
  expect(asked.pendingAction.current).toEqual({
    selectionId: "selection-1",
    documentId: DOCUMENT_ID,
    addToAi: true,
  });

  const styled = setup({ textSelected: true });
  styled.run("style");
  expect(styled.document.ids()).toHaveLength(1);
  expect(styled.styleMenuRequests()).toBe(1);
});

it("opens a saved highlight in a new note", async () => {
  const { reader, run } = setup({
    annotationSelected: true,
    contentEntities: [textSelector()],
  });
  run("note");
  await vi.waitFor(() => expect(reader.emitted).toHaveLength(2));
  expect(reader.emitted).toEqual([
    {
      type: "selectorReferenceAddRequested",
      selectorId: SELECTOR_ID,
      routing: "new-note",
    },
    { type: "highlightClicked", contentId: SELECTOR_ID },
  ]);
});

it("deletes a note that holds only the highlight and removes the highlight from other notes", async () => {
  const { reader, run, questions } = setup({
    annotationSelected: true,
    contentEntities: [
      textSelector(),
      textSelector({ id: OTHER_SELECTOR_ID }),
      note({ id: "only-highlight", referencedIds: [SELECTOR_ID] }),
      note({
        id: "with-text",
        referencedIds: [SELECTOR_ID, OTHER_SELECTOR_ID],
        text: "Read this again",
      }),
    ],
  });
  run("delete");
  await vi.waitFor(() => expect(reader.savedNotes).toHaveLength(1));
  expect(reader.deletedNotes).toEqual(["only-highlight"]);
  expect(reader.savedNotes[0]).toMatchObject({
    id: "with-text",
    content: {
      type: "doc",
      content: [
        { type: "memex-reference", attrs: { contentId: OTHER_SELECTOR_ID } },
        { type: "paragraph" },
      ],
    },
  });
  expect(questions).toEqual([]);
});

it("keeps a highlight that another person's note uses, and asks first", async () => {
  const contentEntities = [
    textSelector(),
    note({ id: "mine", referencedIds: [SELECTOR_ID] }),
    note({
      id: "theirs",
      referencedIds: [SELECTOR_ID],
      userId: "55555555-5555-4555-8555-555555555555",
    }),
  ];
  const refused = setup({
    annotationSelected: true,
    contentEntities,
    confirm: false,
  });
  refused.run("delete");
  await vi.waitFor(() => expect(refused.questions).toHaveLength(1));
  await Promise.resolve();
  expect(refused.reader.deletedNotes).toEqual([]);

  const accepted = setup({ annotationSelected: true, contentEntities });
  accepted.run("delete");
  await vi.waitFor(() =>
    expect(accepted.reader.deletedNotes).toEqual(["mine"]),
  );
  await new Promise((resolve) => setTimeout(resolve));
  expect(accepted.reader.emitted).toEqual([]);
});

it("keeps the notes when another account signs in during the question", async () => {
  const answer = Promise.withResolvers<boolean>();
  const { reader, run, questions } = setup({
    annotationSelected: true,
    contentEntities: [
      textSelector(),
      note({ id: "mine", referencedIds: [SELECTOR_ID] }),
      note({
        id: "theirs",
        referencedIds: [SELECTOR_ID],
        userId: "55555555-5555-4555-8555-555555555555",
      }),
    ],
    confirm: answer.promise,
  });
  run("delete");
  await vi.waitFor(() => expect(questions).toHaveLength(1));
  reader.state.user = { id: "55555555-5555-4555-8555-555555555555" };
  answer.resolve(true);
  await new Promise((resolve) => setTimeout(resolve));
  expect(reader.deletedNotes).toEqual([]);
  expect(reader.savedNotes).toEqual([]);
  expect(reader.emitted).toEqual([]);
});

it("finds the color of one selected highlight and none for two", () => {
  const { context } = createReaderContext();
  const contentEntities = {
    [SELECTOR_ID]: textSelector({ color: 2 }),
    [OTHER_SELECTOR_ID]: textSelector({ id: OTHER_SELECTOR_ID }),
  };
  const target = (selectedIds: string[]) =>
    getSelectedEmbedPdfSelectorColorTarget({
      annotation: createAnnotationScope(
        [highlightAnnotation(), highlightAnnotation({ id: OTHER_SELECTOR_ID })],
        selectedIds,
      ).scope,
      contentEntities,
      context,
    });
  expect(target([SELECTOR_ID])).toMatchObject({
    selectorId: SELECTOR_ID,
    colorValue: "#A7FBB2",
  });
  expect(target([SELECTOR_ID, OTHER_SELECTOR_ID])).toBeNull();
});
