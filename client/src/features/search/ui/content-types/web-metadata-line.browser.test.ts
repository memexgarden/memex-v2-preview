import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import { build } from "esbuild";
import { chromium } from "playwright";
import { expect, onTestFinished, test } from "vitest";

// The line below the title of a list row, in the column of a 1024 px window.
const PAGE = `
  import { createElement as h, useState } from "react";
  import { createRoot } from "react-dom/client";
  import { TagPickerPillList, TagPillGroup } from "@/features/core/ui/components/tag-picker-pill-list";
  import { WebMetadataLine } from "./web-metadata-line";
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
          onTagRemoveClick: () => {},
        }))),
      }));
  }
  window.show = (row) => createRoot(document.querySelector("#root")).render(
    h(FrontendAppProvider, { app: { services: { logger: console } } }, h(Row, row)));
`;

type TestWindow = {
  show(row: { source: string; names: string[] }): void;
};

async function openRow(row: { source: string; names: string[] }) {
  const src = new URL("../../../../", import.meta.url).pathname;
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
  const styles = await compile(
    `@import "./theme.css"; @import "./components/result-card-frame/result-card-content.css";`,
    {
      base: `${src}features/core/ui/`,
      onDependency: () => {},
    },
  );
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
  });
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

test("shows the tags below a source that fills the line", async () => {
  const names = ["Machine learning", "To read"];
  const page = await openRow({
    source: "Ashish Vaswani, Noam Shazeer, Niki Parmar, Jakob Uszkoreit",
    names,
  });

  for (const name of names) {
    const tag = page.getByRole("group").filter({ hasText: name });
    const { x, width } = (await tag.boundingBox())!;
    expect(x + width).toBeLessThanOrEqual(8 + 354);
  }
}, 60_000);

test("keeps a tag beside its source while the remove button shows", async () => {
  const page = await openRow({
    source: "en.wikipedia.org",
    names: ["Transformers and more text"],
  });
  const tag = page.getByRole("group");
  const atRest = (await tag.boundingBox())!;

  await tag.hover();
  await page.getByRole("button", { name: /^Remove / }).waitFor();

  const hovered = (await tag.boundingBox())!;
  expect([hovered.x, hovered.y]).toEqual([atRest.x, atRest.y]);
}, 60_000);

// The remove button makes a tag 29px wider.
test.each([
  { place: "beside", room: 29.5 },
  { place: "below", room: 28.5 },
])(
  "keeps a short tag $place its source when $room px are left",
  async ({ place, room }) => {
    const source = "A long name of a source";
    const page = await openRow({ source, names: ["Tag"] });
    const tag = page.getByRole("group");
    const sourceBox = (await page.getByText(source).boundingBox())!;
    const { width } = (await tag.boundingBox())!;
    const line = page.getByTestId("list-metadata-tags").locator("..");
    await line.evaluate(
      (element, rowWidth) => {
        element.parentElement!.style.width = `${rowWidth}px`;
      },
      sourceBox.width + 12 + width + room,
    );
    const atRest = (await tag.boundingBox())!;
    expect(atRest.x > sourceBox.x + sourceBox.width).toBe(place === "beside");

    await tag.hover();
    await page.getByRole("button", { name: /^Remove / }).waitFor();

    const hovered = (await tag.boundingBox())!;
    expect([hovered.x, hovered.y]).toEqual([atRest.x, atRest.y]);
  },
  60_000,
);

test("draws the focus ring inside the tag, because the card cuts its text box", async () => {
  const page = await openRow({ source: "Source", names: ["Tag"] });

  const tag = page.getByRole("button", { name: "Tag", exact: true });
  await tag.waitFor();

  await page.keyboard.press("Tab");

  const shadow = await tag.evaluate((button) => {
    if (button !== document.activeElement) return "no focus";
    const { boxShadow } = getComputedStyle(button);
    // Each shadow with a size must be inside. The first shadow lies below the tag.
    return boxShadow
      .split(/,(?![^(]*\))/)
      .filter((part) => / 0px 0px 0px [1-9]/.test(part))
      .map((part) => part.includes("inset"));
  });
  expect(shadow).toEqual([true]);
}, 60_000);

test("keeps two tags on one line when only their remove button has no room", async () => {
  const source = "Source";
  const page = await openRow({
    source,
    names: ["Machine learning", "To read"],
  });
  const tags = page.getByRole("group");
  const line = page.getByTestId("list-metadata-tags").locator("..");
  const setWidth = (width: number) =>
    line.evaluate((element, rowWidth) => {
      element.parentElement!.style.width = `${rowWidth}px`;
    }, width);
  await setWidth(900);
  const sourceBox = (await page.getByText(source).boundingBox())!;
  const first = (await tags.first().boundingBox())!;
  const last = (await tags.last().boundingBox())!;

  await setWidth(sourceBox.width + 12 + last.x + last.width - first.x + 5);

  expect((await tags.last().boundingBox())!.y).toBe(
    (await tags.first().boundingBox())!.y,
  );
}, 60_000);
