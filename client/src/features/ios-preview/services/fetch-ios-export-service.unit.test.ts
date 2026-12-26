import { Effect } from "effect";
import { expect, it } from "vitest";
import { FetchIosExportService } from "./fetch-ios-export-service";

const requestExport = (fetch: typeof globalThis.fetch, timeoutMs = 10_000) =>
  Effect.runPromise(
    new FetchIosExportService({ fetch }).requestExport({
      endpoint: "http://localhost:4317/export",
      previewUrl: "http://localhost:3000/iospreview",
      timeoutMs,
    }),
  );

it("returns the exported files", async () => {
  const files = [{ device: "iphone", path: "a.png", width: 1, height: 2 }];
  // A browser refuses its fetch as a method of another object.
  const fetch = function (this: unknown) {
    if (this !== undefined) throw new TypeError("Illegal invocation");
    return Promise.resolve(Response.json({ success: true, files }));
  };
  await expect(requestExport(fetch)).resolves.toEqual(files);
});

it("shows the reason of the bridge", async () => {
  const fetch = async () =>
    Response.json({ success: false, error: "No Chrome" }, { status: 500 });
  await expect(requestExport(fetch)).rejects.toThrow("No Chrome");
});

it("ends an export when the bridge stops in the middle of its answer", async () => {
  const fetch = async () => new Response(new ReadableStream());
  await expect(requestExport(fetch, 20)).rejects.toThrow(
    "Export timed out after 4 minutes.",
  );
});
