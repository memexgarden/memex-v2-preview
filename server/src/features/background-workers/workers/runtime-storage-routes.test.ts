import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import {
  STORAGE_TOKEN,
  listen,
  post,
  sentryReports,
  setUpRuntimeTests,
  startRuntime,
} from "./test-background-workers-runtime";

vi.mock(
  "../../error-handling/services/backend-sentry-service.js",
  async () =>
    (await import("./test-background-workers-runtime")).testSentryModule,
);

setUpRuntimeTests();

describe("background workers storage routes", () => {
  describe("/image/render", () => {
    async function startImageSource() {
      const image = await sharp({
        create: { width: 40, height: 20, channels: 3, background: "red" },
      })
        .png()
        .toBuffer();
      return listen((request, response) => {
        if (request.url !== "/image.png") {
          response.writeHead(404).end();
          return;
        }
        response.writeHead(200, {
          "content-type": "image/png",
          "last-modified": "Thu, 01 Jan 2026 00:00:00 GMT",
          etag: '"source"',
        });
        response.end(image);
      });
    }

    it("renders an image and then answers 304 for the same ETag", async () => {
      const sourceUrl = `${await startImageSource()}/image.png`;
      const origin = await startRuntime();
      const transform = { width: 20 };
      const rendered = await post(`${origin}/image/render`, {
        token: STORAGE_TOKEN,
        body: JSON.stringify({ sourceUrl, transform }),
      });
      expect(rendered.status).toBe(200);
      expect(rendered.headers.get("content-type")).toBe("image/png");
      expect(rendered.headers.get("vary")).toBe("Accept");
      expect(rendered.headers.get("last-modified")).toBe(
        "Thu, 01 Jan 2026 00:00:00 GMT",
      );
      expect(rendered.headers.get("x-request-id")).toBe("request-1");
      const bytes = Buffer.from(await rendered.arrayBuffer());
      expect(rendered.headers.get("content-length")).toBe(String(bytes.length));
      expect(await sharp(bytes).metadata()).toMatchObject({
        width: 20,
        height: 10,
      });

      const etag = rendered.headers.get("etag");
      const cached = await post(`${origin}/image/render`, {
        token: STORAGE_TOKEN,
        body: JSON.stringify({ sourceUrl, transform, ifNoneMatch: etag }),
      });
      expect(cached.status).toBe(304);
      expect(cached.headers.get("etag")).toBe(etag);
      expect(cached.headers.get("vary")).toBe("Accept");
    });

    it("answers with the status and code of a render error", async () => {
      const source = await startImageSource();
      const origin = await startRuntime();
      const missing = await post(`${origin}/image/render`, {
        token: STORAGE_TOKEN,
        body: JSON.stringify({ sourceUrl: `${source}/missing.png` }),
      });
      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({
        error: "Source image not found",
        code: "SourceNotFound",
      });

      const invalid = await post(`${origin}/image/render`, {
        token: STORAGE_TOKEN,
        body: "{",
      });
      expect(invalid.status).toBe(400);
      expect(await invalid.json()).toEqual({ error: "Invalid JSON body" });
      expect(sentryReports).toEqual([]);
    });

    it("stops the source download when the caller disconnects", async () => {
      let markRequested = () => {};
      const requested = new Promise<void>((resolve) => {
        markRequested = resolve;
      });
      let markClosed = () => {};
      const closed = new Promise<void>((resolve) => {
        markClosed = resolve;
      });
      const source = await listen((_request, response) => {
        response.on("close", markClosed);
        markRequested();
      });
      const origin = await startRuntime();
      const caller = new AbortController();
      const response = post(`${origin}/image/render`, {
        token: STORAGE_TOKEN,
        body: JSON.stringify({ sourceUrl: `${source}/image.png` }),
        signal: caller.signal,
      });
      await requested;
      caller.abort();
      await expect(response).rejects.toThrow();
      await closed;
      expect(sentryReports).toEqual([]);
    });
  });

  describe("/internal/storage-quota", () => {
    const quotaRequest = JSON.stringify({
      action: "finish",
      operation: "put",
      reservationId: "00000000-0000-4000-8000-000000000001",
      key: "files/one",
      success: true,
    });

    it("rejects an invalid request", async () => {
      const origin = await startRuntime();
      for (const body of ["{", "{}"]) {
        const response = await post(`${origin}/internal/storage-quota`, {
          token: STORAGE_TOKEN,
          body,
        });
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({
          error: "Invalid quota request",
        });
      }
    });

    it("reports an unavailable database and works again when it is back", async () => {
      vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-key");
      vi.stubEnv("MEMEX_API_URL", "");
      const origin = await startRuntime();
      const unavailable = await post(`${origin}/internal/storage-quota`, {
        token: STORAGE_TOKEN,
        body: quotaRequest,
      });
      expect(unavailable.status).toBe(503);
      expect(await unavailable.json()).toEqual({
        error: "Storage quota unavailable",
      });
      await vi.waitFor(() =>
        expect(sentryReports).toEqual([
          {
            error: expect.any(Error),
            options: { context: "background-workers.storage-quota" },
          },
        ]),
      );

      const database = await listen((_request, response) => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end('{"status":"finished"}');
      });
      vi.stubEnv("MEMEX_API_URL", database);
      const available = await post(`${origin}/internal/storage-quota`, {
        token: STORAGE_TOKEN,
        body: quotaRequest,
      });
      expect(await available.json()).toEqual({ status: "finished" });
      expect(available.status).toBe(200);
    });
  });
});
