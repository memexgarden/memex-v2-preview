import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vitest";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import type { HighlightAnimatorLogic } from "./logic";

declare const logic: HighlightAnimatorLogic;
declare const recorders: MediaRecorder[];
declare const objectUrls: Set<string>;
declare const gifFrames: { count: number };
declare const openPage: () => Promise<void>;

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
        import { createHighlightAnimatorServices } from "@/features/core/live/create-highlight-animator-services";
        import { HighlightAnimatorLogic } from "./logic";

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
        const gifFrames = { count: 0 };
        const read = CanvasRenderingContext2D.prototype.getImageData;
        CanvasRenderingContext2D.prototype.getImageData = function (...args) {
          gifFrames.count += 1;
          return read.apply(this, args);
        };

        const logic = new HighlightAnimatorLogic({
          initialInputs: {
            publicOrigin: location.origin,
            ...createHighlightAnimatorServices(),
          },
        });
        const until = async (isDone) => {
          while (!isDone()) await new Promise((done) => setTimeout(done, 10));
        };
        const openPage = async () => {
          await logic.initialize();
          // The shortest animation keeps the test fast.
          logic.setSpeedFromSliderValue(100);
          const iframe = document.querySelector("iframe");
          logic.surfaceRef.current = document.querySelector("#surface");
          logic.iframeRef.current = iframe;
          logic.setUrlInput(location.origin + "/article");
          logic.loadUrl();
          await until(() => logic.state.frameLoadState !== "running");
          iframe.srcdoc = logic.proxyFrameSrcDoc;
          await new Promise((done) => (iframe.onload = done));
          logic.onFrameLoad();
          iframe.contentWindow
            .getSelection()
            .selectAllChildren(iframe.contentDocument.querySelector("p"));
        };
        Object.assign(globalThis, { logic, recorders, objectUrls, gifFrames, openPage });
      `,
    },
    tsconfig: new URL("../../../../tsconfig.json", import.meta.url).pathname,
    define: { "import.meta.env": "{}" },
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
        ? `<body style="margin:0"><p style="margin:120px">Tools for thought</p><img src="${origin}/picture.png"></body>`
        : `<body style="margin:0"><div id="surface" style="width:800px;height:600px"><iframe style="border:0;width:800px;height:600px"></iframe></div></body>`,
    );
  });
  await new Promise<void>((listening) =>
    server.listen(0, "127.0.0.1", listening),
  );
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch({ channel: "chrome" });
});

afterAll(async () => {
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
});

/** The real tool with a loaded page and its text selected. */
async function openTool() {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  const downloads: string[] = [];
  page.on("download", (file) => downloads.push(file.suggestedFilename()));
  await page.goto(origin);
  await page.addScriptTag({ content: script });
  await page.evaluate(() => openPage());
  return { page, downloads };
}

test.each(["png", "gif", "webm"] as const)(
  "downloads the %s file and releases what the export opened",
  async (format) => {
    const { page } = await openTool();
    const download = page.waitForEvent("download");

    await page.evaluate((chosen) => logic.exportAnimation(chosen), format);

    expect(await page.evaluate(() => logic.state.exportError)).toBeNull();
    expect((await download).suggestedFilename()).toMatch(
      new RegExp(`\\.${format}$`),
    );
    await page.waitForFunction(() => objectUrls.size === 0);
    expect(
      await page.evaluate(() =>
        recorders.map(({ state, stream }) => [
          state,
          stream.getTracks().map(({ readyState }) => readyState),
        ]),
      ),
    ).toEqual(format === "webm" ? [["inactive", ["ended"]]] : []);
  },
  20_000,
);

test("stops the recording when the tool closes", async () => {
  const { page, downloads } = await openTool();
  await page.evaluate(() => void logic.exportAnimation("webm"));
  await page.waitForFunction(() => recorders[0]?.state === "recording");

  await page.evaluate(() => logic.cleanup());

  expect(
    await page.evaluate(() => [
      recorders[0].state,
      recorders[0].stream.getTracks().map(({ readyState }) => readyState),
      objectUrls.size,
    ]),
  ).toEqual(["inactive", ["ended"], 0]);
  await page.waitForTimeout(1000);
  expect(downloads).toEqual([]);
});

test("stops between two frames of a GIF when the tool closes", async () => {
  const { page, downloads } = await openTool();
  await page.evaluate(() => void logic.exportAnimation("gif"));
  await page.waitForFunction(() => gifFrames.count > 0, null, { polling: 1 });

  const framesAtClose = await page.evaluate(async () => {
    await logic.cleanup();
    return gifFrames.count;
  });
  await page.waitForTimeout(500);

  expect(await page.evaluate(() => gifFrames.count)).toBe(framesAtClose);
  expect(downloads).toEqual([]);
});

test("ends the download of a page picture when the tool closes", async () => {
  const { page, downloads } = await openTool();
  const ended = new Promise<void>((closed) => {
    holdPicture = (response) => {
      response.on("close", closed);
      void page.evaluate(() => logic.cleanup());
    };
  });
  onTestFinished(() => {
    holdPicture = undefined;
  });

  await page.evaluate(() => void logic.exportAnimation("png"));

  await ended;
  expect(downloads).toEqual([]);
});

test("shows the message of a recorder that does not start", async () => {
  const { page } = await openTool();

  await page.evaluate(async () => {
    window.MediaRecorder = class extends EventTarget {
      static isTypeSupported = () => true;
      constructor() {
        super();
        throw new Error("The encoder is busy.");
      }
    } as unknown as typeof MediaRecorder;
    await logic.exportAnimation("webm");
  });

  expect(
    await page.evaluate(() => [
      logic.state.exportState,
      logic.state.exportError,
    ]),
  ).toEqual(["error", "The encoder is busy."]);
});
