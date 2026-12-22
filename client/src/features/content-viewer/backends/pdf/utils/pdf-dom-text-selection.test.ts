// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { clonePdfTextSelectionRange } from "./pdf-dom-text-selection";

beforeEach(() => {
  document.body.innerHTML =
    '<div class="textLayer"><span id="a">Attention</span><span id="b">is all</span></div><p id="outside">Notes</p>';
});

function select(startId: string, endId: string): void {
  const range = document.createRange();
  range.setStart(document.getElementById(startId)!.firstChild!, 0);
  range.setEnd(document.getElementById(endId)!.firstChild!, 2);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

it("copies a selection inside the PDF text layer", () => {
  select("a", "b");
  const range = clonePdfTextSelectionRange();
  expect(range?.toString()).toBe("Attentionis");
  expect(range).not.toBe(window.getSelection()!.getRangeAt(0));
});

it("ignores a selection that leaves the text layer, and an empty one", () => {
  select("a", "outside");
  expect(clonePdfTextSelectionRange()).toBeNull();
  window.getSelection()!.removeAllRanges();
  expect(clonePdfTextSelectionRange()).toBeNull();
});
