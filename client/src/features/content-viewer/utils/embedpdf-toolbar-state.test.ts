import { expect, it } from "vitest";
import { subscribeToEmbedPdfToolbarState } from "./embedpdf-toolbar-state";
import { createDocumentManager } from "./test-fixtures/embedpdf-fakes";

type ToolbarStateParams = Parameters<typeof subscribeToEmbedPdfToolbarState>[0];

it("reports a change of each state that the toolbar shows, until it stops", () => {
  const listeners = new Map<string, () => void>();
  const on = (name: string) => (listener: () => void) => {
    listeners.set(name, listener);
    return () => {
      if (listeners.get(name) === listener) {
        listeners.delete(name);
      }
    };
  };
  let changes = 0;
  const cleanups = subscribeToEmbedPdfToolbarState({
    zoom: { onStateChange: on("zoom") },
    search: { onStateChange: on("search") },
    spread: { onSpreadChange: on("spread") },
    scroll: { onStateChange: on("scroll") },
    history: { onHistoryChange: on("history") },
    documentManager: createDocumentManager(),
    ui: { forDocument: () => ({ onSidebarChanged: on("sidebar") }) },
    onToolbarStateChanged: () => {
      changes += 1;
    },
  } as unknown as ToolbarStateParams);
  expect([...listeners.keys()]).toEqual([
    "zoom",
    "search",
    "spread",
    "scroll",
    "history",
    "sidebar",
  ]);
  for (const listener of listeners.values()) {
    listener();
  }
  expect(changes).toBe(6);
  cleanups.forEach((cleanup) => cleanup());
  expect(listeners.size).toBe(0);
});

it("subscribes to nothing when EmbedPDF offers nothing", () => {
  expect(
    subscribeToEmbedPdfToolbarState({
      zoom: null,
      search: null,
      spread: null,
      scroll: null,
      history: null,
      documentManager: null,
      ui: null,
      onToolbarStateChanged: () => undefined,
    }),
  ).toEqual([]);
});
