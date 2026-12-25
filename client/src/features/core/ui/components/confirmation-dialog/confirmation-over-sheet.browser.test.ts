import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import { build } from "esbuild";
import { chromium } from "playwright";
import { expect, onTestFinished, test } from "vitest";

// The parts of the account deletion in the settings of a phone.
const PAGE = `
  import { createElement as h, useState } from "react";
  import { createRoot } from "react-dom/client";
  import { ConfirmationDialogView } from "./index";
  import { OverlayEnvironmentProvider } from "../overlay";
  import { FrontendAppProvider } from "@/features/core/ui/frontend-app-context";
  import { Drawer, DrawerPopup } from "@/features/core/ui/coss/drawer";

  function Settings() {
    const [open, setOpen] = useState(false);
    const close = () => setOpen(false);
    return h(Drawer, { defaultOpen: true },
      h(DrawerPopup, { style: { height: "95vh" } },
        h("button", { onClick: () => setOpen(true) }, "Delete"),
        h(ConfirmationDialogView, {
          open, hasField: true, opensOverSheet: true, title: "Delete account",
          description: "This action is permanent.",
          onConfirm: close, onCancel: close,
        }, h("label", null, "Type Delete to confirm:"))));
  }
  const root = document.querySelector("#root");
  createRoot(root).render(
    h(FrontendAppProvider, { app: { services: { logger: console } } },
      h(OverlayEnvironmentProvider, { anchor: root }, h(Settings))));
`;

async function openPage({ asOnIPhone = false } = {}) {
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
  return page;
}

test("dims the sheet and aligns the text with the field on a phone", async () => {
  const page = await openPage();
  await page.getByRole("button", { name: "Delete" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Delete account" });
  await dialog.waitFor();

  const description = dialog.getByText("This action is permanent.");
  expect(
    await description.evaluate(
      (element) => getComputedStyle(element).textAlign,
    ),
  ).toBe("left");

  const layersBesideDialog = await page.evaluate(() =>
    document
      .elementsFromPoint(195, 700)
      .map((element) => element.getAttribute("data-slot"))
      .filter((slot) => slot != null),
  );
  expect(layersBesideDialog.slice(0, 3)).toEqual([
    "alert-dialog-viewport",
    "alert-dialog-backdrop",
    "drawer-popup",
  ]);
}, 60_000);

test("covers the whole screen with the backdrop on an iPhone", async () => {
  const page = await openPage({ asOnIPhone: true });
  await page.getByRole("button", { name: "Delete" }).click();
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
