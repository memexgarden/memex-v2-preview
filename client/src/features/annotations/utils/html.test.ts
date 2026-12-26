// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import article from "@/features/testing/fixtures/content-types/web.json";
import { anchor, describe as describeRange } from "./html";
import type { Selector } from "./selector-types";
import { TextRange } from "./text-range";

let paragraphs: string[];

function showPage(texts: string[]) {
  document.body.replaceChildren(
    ...texts.map((text) => {
      const paragraph = document.createElement("p");
      paragraph.textContent = text;
      return paragraph;
    }),
  );
}

function highlight(quote: string): Selector[] {
  showPage(paragraphs);
  const start = document.body.textContent.indexOf(quote);
  expect(start).toBeGreaterThan(-1);
  return describeRange(
    document.body,
    TextRange.fromOffsets(document.body, start, start + quote.length).toRange(),
  );
}

beforeEach(() => {
  const source = new DOMParser().parseFromString(
    article.page.cleanedHtml,
    "text/html",
  );
  paragraphs = [...source.querySelectorAll("p")]
    .map((paragraph) => paragraph.textContent.trim())
    .filter(Boolean);
});

async function anchoredText(selectors: Selector[]) {
  const range = await anchor(document.body, selectors);
  return range.toString();
}

describe("a highlight on a page that changed", () => {
  it.each([
    "In 2014, the",
    "The top of",
    "According to Bush, the memex would have features other than linking.",
  ])("is not found when its passage is gone: %s", async (quote) => {
    const selectors = highlight(quote);
    showPage(paragraphs.filter((text) => !text.includes(quote)));

    await expect(anchoredText(selectors)).rejects.toThrow("Quote not found");
  });

  const sentence =
    "In September 1945, Life magazine published an illustration by Alfred D. Crimi";

  it.each([
    ["a changed word", sentence.replace("illustration", "drawing")],
    ["a new footnote", sentence.replace("1945,", "1945,[12]")],
  ])("stays on its passage after %s", async (_change, edited) => {
    const selectors = highlight(sentence);
    showPage(paragraphs.map((text) => text.replace(sentence, edited)));

    expect(await anchoredText(selectors)).toBe(edited);
  });

  it("stays on its text when the surroundings are new", async () => {
    const quote = "According to Life magazine";
    const selectors = highlight(quote);
    showPage([paragraphs[0], quote, paragraphs[1]]);

    expect(await anchoredText(selectors)).toBe(quote);
  });
});
