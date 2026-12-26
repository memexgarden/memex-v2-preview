import { readFile } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vitest";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";

declare const recorders: MediaRecorder[];
declare const objectUrls: Set<string>;
declare const closeTool: () => void;

const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

let browser: Browser;
let server: Server;
let origin: string;
let script: string;
/** Holds the answer with its body open, when a test sets it. */
let holdPicture: ((response: ServerResponse) => void) | undefined;

beforeAll(async () => {
  const bundle = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        import { createElement } from "react";
        import { createRoot } from "react-dom/client";
        import { createApp } from "../../core/tests";
        import { OverlayEnvironmentProvider } from "../../core/ui/components/overlay";
        import { FrontendAppProvider } from "../../core/ui/frontend-app-context";
        import { HighlightAnimatorRoute } from "../../../../touchpoints/web/website/highlight-animator-route";

        const recorders = [];
        const NativeRecorder = MediaRecorder;
        window.MediaRecorder = class extends NativeRecorder {
          constructor(...args) {
            super(...args);
            recorders.push(this);
          }
        };
        const objectUrls = new Set();
        const create = URL.createObjectURL.bind(URL);
        const revoke = URL.revokeObjectURL.bind(URL);
        URL.createObjectURL = (blob) => {
          const url = create(blob);
          objectUrls.add(url);
          return url;
        };
        URL.revokeObjectURL = (url) => {
          objectUrls.delete(url);
          revoke(url);
        };
        const rootElement = document.querySelector("#root");
        const root = createRoot(rootElement);
        root.render(
          createElement(
            FrontendAppProvider,
            { app: createApp() },
            createElement(
              OverlayEnvironmentProvider,
              { anchor: rootElement },
              createElement(HighlightAnimatorRoute),
            ),
          ),
        );
        const closeTool = () => root.unmount();
        Object.assign(globalThis, { recorders, objectUrls, closeTool });
      `,
    },
    tsconfig: new URL("../../../../tsconfig.json", import.meta.url).pathname,
    define: { "import.meta.env": "{}", "process.env": "{}" },
    jsx: "automatic",
    bundle: true,
    write: false,
  });
  script = bundle.outputFiles[0].text;
  server = createServer((request, response) => {
    const { pathname } = new URL(request.url!, "http://localhost");
    response.setHeader("cache-control", "no-store");
    if (pathname === "/picture.png") {
      response.setHeader("content-type", "image/png");
      if (request.headers["sec-fetch-dest"] === "empty" && holdPicture) {
        response.write(PICTURE.subarray(0, 8));
        holdPicture(response);
        return;
      }
      response.end(PICTURE);
      return;
    }
    response.setHeader("content-type", "text/html");
    response.end(
      pathname === "/tools/highlight-animator/proxy-html"
        ? `<body style="margin:0"><p style="margin:240px 240px 2000px;color:white;background:navy">Tools for thought</p><img src="${origin}/picture.png"><img src="${origin}/picture.png?2"></body>`
        : `<style>iframe { width: 1200px; height: 800px }</style><div id="root"></div>`,
    );
  });
  await new Promise<void>((listening) =>
    server.listen(0, "127.0.0.1", listening),
  );
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch({
    channel: process.env.GITHUB_ACTIONS === "true" ? "chrome" : undefined,
  });
});

afterAll(async () => {
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
});

/** The mounted tool with a loaded page and its text selected. */
async function openTool({ controlClock = false } = {}) {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  if (controlClock) await page.clock.install();
  await page.goto(origin);
  await page.addScriptTag({ content: script });
  await page.getByLabel("Website URL").fill(`${origin}/article`);
  await page.getByRole("button", { name: "Load" }).click();
  const text = page
    .frameLocator('iframe[title="Website preview"]')
    .getByText("Tools for thought");
  await text.evaluate((paragraph) => {
    const { defaultView } = paragraph.ownerDocument;
    defaultView!.scrollTo(0, 100);
    defaultView!.getSelection()!.selectAllChildren(paragraph);
  });
  return { page };
}

/** Keeps the body of each picture that an export downloads open. */
function holdPictures(hold: (response: ServerResponse) => void) {
  holdPicture = hold;
  onTestFinished(() => {
    holdPicture = undefined;
  });
}

const startExport = (page: Page, format: string) =>
  page.getByRole("button", { name: format }).click();

/** The state of each recorder and of its one video track. */
const recorderStates = (page: Page) =>
  page.evaluate(() =>
    recorders.map(({ state, stream }) => [
      state,
      ...stream.getTracks().map(({ readyState }) => readyState),
    ]),
  );

test.each(["PNG", "GIF", "WebM"])(
  "downloads the %s file and releases what the export opened",
  async (format) => {
    const { page } = await openTool();
    const download = page.waitForEvent("download");

    await startExport(page, format);

    expect((await download).suggestedFilename()).toMatch(
      new RegExp(`\\.${format}$`, "i"),
    );
    await page.waitForFunction(() => objectUrls.size === 0);
    expect(await recorderStates(page)).toEqual(
      format === "WebM" ? [["inactive", "ended"]] : [],
    );
  },
  20_000,
);

test.each(["PNG", "GIF"])(
  "downloads the same %s file when the tool closes during the export",
  async (format) => {
    const { page } = await openTool();
    const exportFile = async () => {
      const download = page.waitForEvent("download");
      await startExport(page, format);
      return readFile(await (await download).path());
    };
    const file = await exportFile();
    holdPictures((response) => {
      void page
        .evaluate(() => closeTool())
        .then(() => response.end(PICTURE.subarray(8)));
    });

    const fileAfterClose = await exportFile();

    expect(await page.locator("#root").innerHTML()).toBe("");
    expect(fileAfterClose.equals(file)).toBe(true);
    await page.waitForFunction(() => objectUrls.size === 0);
  },
  20_000,
);

test("finishes a started recording when the tool closes", async () => {
  const { page } = await openTool();
  const download = page.waitForEvent("download");
  await startExport(page, "WebM");
  await page.waitForFunction(() => recorders[0]?.state === "recording");

  await page.evaluate(() => closeTool());

  expect(await recorderStates(page)).toEqual([["recording", "live"]]);
  await download;
  expect(await recorderStates(page)).toEqual([["inactive", "ended"]]);
  await page.waitForFunction(() => objectUrls.size === 0);
}, 20_000);

test("downloads the file without a picture that does not arrive", async () => {
  const { page } = await openTool({ controlClock: true });
  let ended = false;
  const held = new Promise<void>((resolve) => {
    holdPictures((response) => {
      response.on("close", () => (ended = true));
      resolve();
    });
  });
  const download = page.waitForEvent("download");
  await startExport(page, "PNG");
  await held;

  await page.clock.fastForward(30_000);

  await download;
  await expect.poll(() => ended).toBe(true);
});

test("shows a lost picture while another one is on its way", async () => {
  const { page } = await openTool();
  const held: ServerResponse[] = [];
  holdPictures((response) => {
    if (held.push(response) > 1) response.destroy();
  });

  await startExport(page, "PNG");

  await page.getByRole("alert").waitFor();
  await expect.poll(() => held[0].destroyed).toBe(true);
});

test("releases the recorder when a frame cannot be drawn", async () => {
  const { page } = await openTool();
  await startExport(page, "WebM");
  await page.waitForFunction(() => recorders[0]?.state === "recording");

  await page.evaluate(() => {
    CanvasRenderingContext2D.prototype.drawImage = () => {
      throw new Error("The canvas is lost.");
    };
  });

  await page.getByRole("alert").getByText("The canvas is lost.").waitFor();
  expect(await recorderStates(page)).toEqual([["inactive", "ended"]]);
});

test("shows the message of a recorder that does not start", async () => {
  const { page } = await openTool();
  await page.evaluate(() => {
    window.MediaRecorder = class {
      static isTypeSupported = () => true;
      constructor() {
        throw new Error("The encoder is busy.");
      }
    } as unknown as typeof MediaRecorder;
  });

  await startExport(page, "WebM");

  await page.getByRole("alert").getByText("The encoder is busy.").waitFor();
});
