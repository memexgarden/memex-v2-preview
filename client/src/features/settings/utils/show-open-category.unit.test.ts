// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { showOpenCategory } from "./show-open-category";

it("shows the open category in the middle of the row that scrolls", () => {
  document.body.innerHTML =
    '<div data-slot="scroll-area-viewport"><button></button></div>';
  const row = document.querySelector("div")!;
  const category = document.querySelector("button")!;
  vi.spyOn(row, "getBoundingClientRect").mockReturnValue(
    new DOMRect(16, 0, 300, 40),
  );
  vi.spyOn(category, "getBoundingClientRect").mockReturnValue(
    new DOMRect(700, 0, 100, 32),
  );

  showOpenCategory(category);

  // The middle of the category moves from 750 to the middle of the row, 166.
  expect(row.scrollLeft).toBe(584);
});
