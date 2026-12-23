// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { handlePdfKeyDown } from "./embedpdf-keyboard-actions";
import {
  createAnnotationScope,
  createDocumentManager,
  createReaderContext,
  createRegistry,
  DOCUMENT_ID,
  highlightAnnotation,
  OTHER_SELECTOR_ID,
  SELECTOR_ID,
} from "./test-fixtures/embedpdf-fakes";

afterEach(() => {
  document.body.replaceChildren();
});

function setup(params: {
  selectedIds?: string[];
  pending?: boolean;
  commandIds?: string[];
}) {
  const annotations = createAnnotationScope(
    [highlightAnnotation(), highlightAnnotation({ id: OTHER_SELECTOR_ID })],
    params.selectedIds,
  );
  const executed: unknown[][] = [];
  const registry = createRegistry({
    annotation: { forDocument: () => annotations.scope },
    "document-manager": createDocumentManager(),
    commands: {
      resolve: (id: string) => {
        if (!params.commandIds?.includes(id)) {
          throw new Error(`Command not found: ${id}`);
        }
      },
      execute: (...args: unknown[]) => executed.push(args),
    },
  });
  const { context, emitted } = createReaderContext();
  const press = (
    init: KeyboardEventInit,
    target: HTMLElement = document.body,
  ) => {
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      composed: true,
      ...init,
    });
    const listener = (keyEvent: KeyboardEvent) =>
      handlePdfKeyDown({
        context,
        registryRef: { current: registry },
        pendingPdfImageSelectionsRef: {
          current: new Map(
            params.pending
              ? [
                  [
                    "selection-1",
                    {
                      selectionId: "selection-1",
                      documentId: DOCUMENT_ID,
                      annotation: highlightAnnotation(),
                    },
                  ],
                ]
              : [],
          ),
        },
        event: keyEvent,
      });
    window.addEventListener("keydown", listener, true);
    target.dispatchEvent(event);
    window.removeEventListener("keydown", listener, true);
    return event.defaultPrevented;
  };
  return { emitted, executed, press };
}

const COMMAND_IDS = [
  "annotation:delete-selected",
  "annotation:delete-all-selected",
];

it("deletes one or all selected annotations with Backspace", () => {
  const one = setup({ selectedIds: [SELECTOR_ID], commandIds: COMMAND_IDS });
  expect(one.press({ key: "Backspace" })).toBe(true);
  expect(one.executed).toEqual([
    ["annotation:delete-selected", DOCUMENT_ID, "api"],
  ]);
  const two = setup({
    selectedIds: [SELECTOR_ID, OTHER_SELECTOR_ID],
    commandIds: COMMAND_IDS,
  });
  two.press({ key: "Backspace" });
  expect(two.executed).toEqual([
    ["annotation:delete-all-selected", DOCUMENT_ID, "api"],
  ]);
});

it("shows an error when EmbedPDF has no delete command", () => {
  const { emitted, press } = setup({ selectedIds: [SELECTOR_ID] });
  press({ key: "Backspace" });
  expect(emitted).toEqual([
    {
      type: "showError",
      errorCategory: "red",
      message: "Failed to delete PDF highlight",
    },
  ]);
});

it("leaves the key to the page in a text field, with a modifier, or without a selection", () => {
  const { executed, press } = setup({
    selectedIds: [SELECTOR_ID],
    commandIds: COMMAND_IDS,
  });
  const input = document.body.appendChild(document.createElement("input"));
  expect(press({ key: "Backspace" }, input)).toBe(false);
  expect(press({ key: "Backspace", metaKey: true })).toBe(false);
  expect(executed).toEqual([]);
  const none = setup({ commandIds: COMMAND_IDS });
  expect(none.press({ key: "Backspace" })).toBe(false);
  expect(none.executed).toEqual([]);
});

it("dismisses an unconfirmed selection with Escape, and otherwise leaves Escape alone", () => {
  const pending = setup({ pending: true });
  expect(pending.press({ key: "Escape" })).toBe(true);
  expect(pending.emitted).toEqual([
    { type: "pdfImageSelectionDismissed", selectionId: "selection-1" },
  ]);
  expect(setup({}).press({ key: "Escape" })).toBe(false);
});
