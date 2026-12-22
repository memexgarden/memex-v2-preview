// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import {
  hideEmbedPdfNativeMenuBar,
  shouldShowEmbedPdfNativeMenuBar,
} from "./embedpdf-viewer-chrome";
import { createRegistry } from "./test-fixtures/embedpdf-fakes";

afterEach(() => {
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
});

it("shows EmbedPDF's own menu bar only on request", () => {
  expect(shouldShowEmbedPdfNativeMenuBar()).toBe(false);
  window.history.replaceState(null, "", "/?showEmbedPdfNativeMenuBar=1");
  expect(shouldShowEmbedPdfNativeMenuBar()).toBe(true);
  window.history.replaceState(null, "", "/");
  window.localStorage.setItem("memex:show-embedpdf-native-menu-bar", "1");
  expect(shouldShowEmbedPdfNativeMenuBar()).toBe(true);
});

it("closes the menu bar of each open document once", () => {
  const closed: string[] = [];
  hideEmbedPdfNativeMenuBar(
    createRegistry({
      "document-manager": {
        getOpenDocuments: () => [{ id: "a" }, { id: "b" }],
        getActiveDocumentId: () => "b",
      },
      ui: {
        forDocument: (documentId: string) => ({
          closeToolbarSlot: (placement: string, slot: string) =>
            closed.push(`${documentId}:${placement}:${slot}`),
        }),
      },
    }),
  );
  expect(closed).toEqual(["a:top:main", "b:top:main"]);
});
