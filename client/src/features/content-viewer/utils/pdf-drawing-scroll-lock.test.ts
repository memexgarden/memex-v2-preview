// @vitest-environment jsdom
import { expect, it } from "vitest";
import {
  lockPdfDrawingScrollContainer,
  unlockPdfDrawingScrollContainer,
} from "./pdf-drawing-scroll-lock";

it("locks the scroll container and restores its own styles", () => {
  const element = document.createElement("div");
  element.style.overflowY = "scroll";
  element.style.touchAction = "pan-y";

  const lock = lockPdfDrawingScrollContainer(element);
  expect(element.style.overflowY).toBe("hidden");
  expect(element.style.overscrollBehavior).toBe("contain");
  expect(element.style.touchAction).toBe("none");
  expect(element.dataset.pdfDrawingScrollLocked).toBe("true");

  unlockPdfDrawingScrollContainer(lock);
  expect(element.style.overflowY).toBe("scroll");
  expect(element.style.overscrollBehavior).toBe("");
  expect(element.style.touchAction).toBe("pan-y");
  expect(element.dataset.pdfDrawingScrollLocked).toBeUndefined();
});

it("keeps the outer lock when a nested lock ends", () => {
  const element = document.createElement("div");
  const outer = lockPdfDrawingScrollContainer(element);
  const inner = lockPdfDrawingScrollContainer(element);

  unlockPdfDrawingScrollContainer(inner);
  expect(element.dataset.pdfDrawingScrollLocked).toBe("true");
  expect(element.style.overflowY).toBe("hidden");

  unlockPdfDrawingScrollContainer(outer);
  expect(element.dataset.pdfDrawingScrollLocked).toBeUndefined();
});
