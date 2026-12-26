import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as mupdf from "mupdf";
import {
  ObjectStorageError,
  type ObjectStorageServiceInterface,
} from "@app/common/features/object-storage/types";
import {
  runFunctionHandler,
  type FunctionHandlerReturn,
} from "../../core/handlers/handler-effect";

type Upload = Parameters<ObjectStorageServiceInterface["upload"]>[0];
type Screenshots = {
  pagesProcessed: number;
  uploads: { pageNumber: number; byteLength: number }[];
};
// The test type check cannot read the `.ts` import paths of server/functions.
const load = async (file: string) =>
  import(`../../../../functions/pdf-screenshot-mupdf/${file}.ts`);
const { PdfScreenshotLogic } = (await load("logic")) as {
  PdfScreenshotLogic: new (
    storage: unknown,
    source: { readFile(path: string): Promise<Uint8Array> },
    render: unknown,
  ) => { execute(input: object): FunctionHandlerReturn<Screenshots> };
};
const { PdfScreenshotStorage } = (await load("storage")) as {
  PdfScreenshotStorage: new (
    objectStorage: Pick<ObjectStorageServiceInterface, "upload">,
  ) => unknown;
};
const { MupdfService } = (await load("services")) as {
  MupdfService: new () => unknown;
};

/** Every document, page and image that the renderer keeps in its memory. */
let live: Set<string>;
beforeEach(() => {
  live = new Set();
  const { loadPage } = mupdf.PDFDocument.prototype;
  const openDocument = mupdf.Document.openDocument.bind(mupdf.Document);
  const { toPixmap } = mupdf.PDFPage.prototype;
  let count = 0;
  const track = <Value extends { destroy(): void }>(
    kind: string,
    value: Value,
  ) => {
    const name = `${kind} ${(count += 1)}`;
    const destroy = value.destroy.bind(value);
    live.add(name);
    value.destroy = () => {
      live.delete(name);
      destroy();
    };
    return value;
  };
  vi.spyOn(mupdf.Document, "openDocument").mockImplementation((...args) =>
    track("document", openDocument(...args)),
  );
  vi.spyOn(mupdf.PDFDocument.prototype, "loadPage").mockImplementation(
    function (this: mupdf.PDFDocument, index) {
      return track("page", loadPage.call(this, index));
    },
  );
  vi.spyOn(mupdf.PDFPage.prototype, "toPixmap").mockImplementation(function (
    this: mupdf.PDFPage,
    ...args
  ) {
    return track("image", toPixmap.apply(this, args));
  });
});
afterEach(() => vi.restoreAllMocks());

function createPdf(pages: number): string {
  const document = new mupdf.PDFDocument();
  for (let page = 0; page < pages; page += 1) {
    document.insertPage(
      -1,
      document.addPage([0, 0, 72, 72], 0, document.newDictionary(), ""),
    );
  }
  return Buffer.from(document.saveToBuffer("").asUint8Array()).toString(
    "base64",
  );
}

const screenshot = (
  input: object,
  upload: ObjectStorageServiceInterface["upload"],
) =>
  runFunctionHandler({
    handler: () =>
      new PdfScreenshotLogic(
        new PdfScreenshotStorage({ upload }),
        { readFile: async () => new Uint8Array() },
        new MupdfService(),
      ).execute(input),
    input: {},
    deps: {},
  }) as Promise<Screenshots>;

it("uploads the selected pages in order and frees the document", async () => {
  const stored: Upload[] = [];
  const result = await screenshot(
    { pdfBase64: createPdf(3), pageNumbers: [3, 1, 9], storagePrefix: "shots" },
    async (object) => {
      stored.push(object);
      return { data: { path: object.path }, error: null };
    },
  );

  expect(stored.map(({ bucket, path }) => `${bucket}/${path}`)).toEqual([
    "images/shots/page-0001.png",
    "images/shots/page-0003.png",
  ]);
  for (const { body, contentType } of stored) {
    expect(contentType).toBe("image/png");
    expect(Buffer.from(body as Uint8Array).toString("latin1", 1, 4)).toBe(
      "PNG",
    );
  }
  expect(result.pagesProcessed).toBe(2);
  expect(result.uploads.every(({ byteLength }) => byteLength > 0)).toBe(true);
  expect([...live]).toEqual([]);
});

it("frees the document when an upload fails", async () => {
  const upload = vi.fn(async () => ({
    data: null,
    error: new ObjectStorageError("storage is full", 507),
  }));

  await expect(screenshot({ pdfBase64: createPdf(2) }, upload)).rejects.toThrow(
    "storage is full",
  );
  expect(upload).toHaveBeenCalledOnce();
  expect([...live]).toEqual([]);
});
