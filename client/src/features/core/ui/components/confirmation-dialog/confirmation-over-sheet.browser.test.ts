import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import { build } from "esbuild";
import { chromium, type Page } from "playwright";
import { expect, onTestFinished, test } from "vitest";

// The two confirmations that a phone opens from a sheet, and the same tag
// deletion beside no sheet, as on a wide screen.
const PAGE = `
  import { createElement as h, useState } from "react";
  import { createRoot } from "react-dom/client";
  import { ConfirmationDialogView } from "./index";
  import { OverlayEnvironmentProvider } from "../overlay";
  import { FrontendAppProvider } from "@/features/core/ui/frontend-app-context";
  import { MobileBottomSheetPortal } from "@/features/mobile-bottom-sheet/ui";
  import { TagPickerItemConfirmation } from "@/features/tag-picker/ui/tag-picker-item-confirmation";

  const tag = { id: "t", name: "Old", type: "tag" };
  function Confirmations({ documentSurface }) {
    const [open, setOpen] = useState(null);
    const close = () => setOpen(null);
    return h("div", { style: { paddingTop: 48 } },
      h("button", { onClick: () => setOpen("account") }, "Delete account"),
      h("button", { onClick: () => setOpen("tag") }, "Delete tag"),
      h(ConfirmationDialogView, {
        open: open === "account", hasField: true, title: "Delete account",
        description: "This action is permanent.",
        onConfirm: close, onCancel: close,
      }, h("label", null, "Type Delete to confirm:")),
      h(TagPickerItemConfirmation, {
        documentSurface,
        state: { pendingDeleteItem: open === "tag" ? tag : undefined },
        logic: { cancelPendingDeleteItem: close, confirmPendingDeleteItem: close },
      }));
  }
  const root = document.querySelector("#root");
  const pointerTracking = { start() {}, getLastPointerDownViewportY: () => null };
  window.show = ({ inSheet, documentSurface }) => createRoot(root).render(
    h(FrontendAppProvider, { app: { services: { logger: console, pointerTracking } } },
      h(OverlayEnvironmentProvider, { anchor: root }, inSheet
        ? h(MobileBottomSheetPortal, { portalContainer: document.body, panelHeight: "95vh", documentSurface },
            h(Confirmations, { documentSurface }))
        : h(Confirmations, { documentSurface }))));
`;

async function openPage({
  asOnIPhone = false,
  inSheet = true,
  documentSurface = undefined as "injected" | undefined,
} = {}) {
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
    sources: ["coss", "components"].map((folder) => ({
      base: `${src}features/core/ui/${folder}`,
      pattern: "**/*",
      negated: false,
    })),
  }).scan();
  // Chromium does not know this property, so the rules for iPhones stay off.
  const css = styles
    .build(classNames)
    .replaceAll(
      /@supports \(-webkit-touch-callout:\s*none\)/g,
      asOnIPhone ? "@supports (display: block)" : "$&",
    );
  const browser = await chromium.launch({
    channel: process.env.GITHUB_ACTIONS === "true" ? "chrome" : undefined,
  });
  onTestFinished(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(5_000);
  await page.setContent(
    `<!doctype html><style>${css}</style><div id="root"></div>`,
  );
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.evaluate(
    (options) =>
      (window as unknown as { show(value: unknown): void }).show(options),
    { inSheet, documentSurface },
  );
  return page;
}

/** The dialog and sheet parts beside the dialog, from the front. */
const getLayersBesideDialog = (page: Page) =>
  page.evaluate(() =>
    document
      .elementsFromPoint(195, 700)
      .map((element) => element.getAttribute("data-slot"))
      .filter(
        (slot) => slot != null && /^(alert-)?dialog|^drawer-popup/.test(slot),
      ),
  );

test("aligns the text with the field on a phone", async () => {
  const page = await openPage();
  await page.getByRole("button", { name: "Delete account" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Delete account" });

  const description = dialog.getByText("This action is permanent.");

  expect(await dialog.getAttribute("aria-describedby")).toBe(
    await description.evaluate((element) => element.id || "no id"),
  );
  expect(
    await description.evaluate(
      (element) => getComputedStyle(element).textAlign,
    ),
  ).toBe("start");
}, 60_000);

test.each([
  { name: "Delete account", documentSurface: undefined, kind: "alert-dialog" },
  { name: "Delete tag", documentSurface: undefined, kind: "alert-dialog" },
  { name: "Delete tag", documentSurface: "injected" as const, kind: "dialog" },
])(
  "dims the sheet behind $name ($kind)",
  async ({ name, documentSurface, kind }) => {
    const page = await openPage({ documentSurface });
    await page.getByRole("button", { name }).click();
    await page.getByRole("alertdialog", { name }).waitFor();

    expect(await getLayersBesideDialog(page)).toEqual([
      `${kind}-viewport`,
      `${kind}-backdrop`,
      "drawer-popup",
    ]);
  },
  60_000,
);

test("dims the page once when there is no sheet", async () => {
  const page = await openPage({ inSheet: false });
  await page.getByRole("button", { name: "Delete tag" }).click();
  await page.getByRole("alertdialog", { name: "Delete tag" }).waitFor();

  expect(await getLayersBesideDialog(page)).toEqual([
    "alert-dialog-viewport",
    "alert-dialog-backdrop",
  ]);
}, 60_000);

test("covers the whole screen with the backdrop on an iPhone", async () => {
  const page = await openPage({ asOnIPhone: true });
  await page.getByRole("button", { name: "Delete account" }).click();
  await page.getByRole("alertdialog", { name: "Delete account" }).waitFor();

  const backdrop = page.locator('[data-slot="alert-dialog-backdrop"]');

  expect(
    await backdrop.evaluate((element) => getComputedStyle(element).position),
  ).toBe("absolute");
  expect(await backdrop.boundingBox()).toEqual({
    x: 0,
    y: 0,
    width: 390,
    height: 844,
  });
}, 60_000);
