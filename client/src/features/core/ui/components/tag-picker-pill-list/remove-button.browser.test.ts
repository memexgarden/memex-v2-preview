import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import { build } from "esbuild";
import { chromium, type Page } from "playwright";
import { expect, onTestFinished, test } from "vitest";

// The line below the title of a list row, in the column of a 1024 px window.
const PAGE = `
  import { createElement as h, useState } from "react";
  import { createRoot } from "react-dom/client";
  import { TagPickerPillList, TagPillGroup } from "./index";
  import { WebMetadataLine } from "@/features/search/ui/content-types/web-metadata-line";
  import { FrontendAppProvider } from "@/features/core/ui/frontend-app-context";

  function Row({ source, names }) {
    const [hovered, setHovered] = useState(null);
    return h("div", { style: { width: 354 } },
      h(WebMetadataLine, {
        hasFavicon: false,
        displayDomain: source,
        listMetadataTags: h("span", null, h(TagPillGroup, { className: "flex flex-wrap items-center gap-1 min-w-0" }, h(TagPickerPillList, {
          inline: true,
          tags: names.map((name) => ({ id: name, name })),
          hoveringTagId: hovered,
          onTagMouseEnter: setHovered,
          onTagMouseLeave: () => setHovered(null),
          onTagRemoveClick: (id) => window.removed.push(id),
        }))),
      }));
  }
  window.removed = [];
  window.show = (row) => createRoot(document.querySelector("#root")).render(
    h(FrontendAppProvider, { app: { services: { logger: console } } }, h(Row, row)));
`;

type TestWindow = {
  removed: string[];
  show(row: { source: string; names: string[] }): void;
};

async function openRow(
  row: { source: string; names: string[] },
  { hasTouch = false } = {},
) {
  const src = new URL("../../../../../", import.meta.url).pathname;
  const bundle = await build({
    stdin: { resolveDir: import.meta.dirname, contents: PAGE },
    tsconfig: `${src}../tsconfig.json`,
    define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
    loader: { ".css": "empty" },
    jsx: "automatic",
    bundle: true,
    write: false,
    logLevel: "error",
  });
  const styles = await compile(`@import "./theme.css";`, {
    base: `${src}features/core/ui/`,
    onDependency: () => {},
  });
  const classNames = new Scanner({
    sources: [
      "core/ui/coss",
      "core/ui/components",
      "search/ui/content-types",
    ].map((folder) => ({
      base: `${src}features/${folder}`,
      pattern: "**/*",
      negated: false,
    })),
  }).scan();
  const browser = await chromium.launch({
    channel: process.env.GITHUB_ACTIONS === "true" ? "chrome" : undefined,
  });
  onTestFinished(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1024, height: 400 },
    hasTouch,
    isMobile: hasTouch,
  });
  page.setDefaultTimeout(5_000);
  await page.setContent(
    `<!doctype html><style>${styles.build(classNames)}</style><div id="root"></div>`,
  );
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.evaluate(
    (shown) => (window as unknown as TestWindow).show(shown),
    row,
  );
  return page;
}

const getRemoved = (page: Page) =>
  page.evaluate(() => (window as unknown as TestWindow).removed);

const ROWS = [
  { source: "en.wikipedia.org", names: ["Transformers and more text"] },
  { source: "Kaiming He 2015", names: ["Transformers", "To read"] },
];

test.each(ROWS)(
  "keeps a tag beside $source in place under the pointer",
  async (row) => {
    const page = await openRow(row);
    const tag = page.getByRole("group").first();
    const atRest = await tag.boundingBox();

    await tag.hover();
    const remove = page.getByRole("button", { name: `Remove ${row.names[0]}` });
    await remove.waitFor();

    expect(await tag.boundingBox()).toEqual(atRest);
    const button = (await remove.boundingBox())!;
    expect(button.y + button.height / 2).toBeCloseTo(
      atRest!.y + atRest!.height / 2,
      0,
    );
    await remove.click();
    expect(await getRemoved(page)).toEqual([row.names[0]]);
  },
  60_000,
);

test("keeps a tag in place under the keyboard focus", async () => {
  const page = await openRow(ROWS[0]!);
  const tag = page.getByRole("group").first();
  const atRest = await tag.boundingBox();

  await page.keyboard.press("Tab");
  const remove = page.getByRole("button", { name: /^Remove / });
  await remove.waitFor();
  expect(await tag.boundingBox()).toEqual(atRest);

  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  expect(await getRemoved(page)).toEqual(ROWS[0]!.names);
}, 60_000);

test("does not remove a tag that a finger taps at its end", async () => {
  const page = await openRow(ROWS[1]!, { hasTouch: true });
  const tag = (await page.getByRole("group").first().boundingBox())!;

  await page.touchscreen.tap(tag.x + tag.width - 6, tag.y + tag.height / 2);

  await page.getByRole("button", { name: "Remove Transformers" }).waitFor();
  expect(await getRemoved(page)).toEqual([]);
}, 60_000);

test("shortens a tag that is wider than the line", async () => {
  const page = await openRow({ source: "", names: ["Long name ".repeat(9)] });
  const label = page.getByText("Long name");

  const { box, isCut } = await label.evaluate((element) => ({
    box: element.closest("[role=group]")!.getBoundingClientRect().width,
    isCut:
      element.scrollWidth > element.clientWidth &&
      getComputedStyle(element).textOverflow === "ellipsis",
  }));
  expect(box).toBeLessThanOrEqual(354);
  expect(isCut).toBe(true);
}, 60_000);
