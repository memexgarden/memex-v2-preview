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
