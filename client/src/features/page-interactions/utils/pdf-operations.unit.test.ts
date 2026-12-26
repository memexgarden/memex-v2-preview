import { expect, it, vi } from "vitest";
import { RemoteMediaService } from "../services/remote-media-service";
import { SignedObjectUploadStorage } from "../storage/signed-object-upload-storage";
import { bindOperation } from "./bind-operation";
import type { OperationContext } from "./operation-context";
import {
  fetchPdfBytesByUrl,
  uploadPdfSourceForIngestion,
} from "./pdf-operations";

const PDF_URL = "https://example.com/paper.pdf";

/** The operations with the real service and storage. The network is a double. */
function setup(fetch: typeof globalThis.fetch) {
  const background = new AbortController();
  const view = new AbortController();
  const context = {
    deps: {
      remoteMediaService: new RemoteMediaService({
        fetch,
        functionsUrl: "https://memex.test/functions/",
      }),
      signedObjectUploadStorage: new SignedObjectUploadStorage({ fetch }),
      services: {
        auth: {
          getCurrentUser: async () => ({ uid: "user-1" }),
          getCurrentSession: async () => ({ accessToken: "access" }),
        },
        cloudFunctions: {
          callFunction: async () => ({
            bucket: "uploads",
            temporaryUploadId: "1",
            storagePath: "1.pdf",
            signedUploadUrl: "https://storage.test/1.pdf",
          }),
        },
      },
    },
    getRunSignal: () => background.signal,
  } as unknown as OperationContext;
  const caller = { rpcContext: { signal: view.signal } };
  return {
    background,
    view,
    download: () =>
      bindOperation(context, fetchPdfBytesByUrl).call(caller as never, {
        url: PDF_URL,
      }),
    upload: () =>
      bindOperation(context, uploadPdfSourceForIngestion).call(
        caller as never,
        { bytes: new Uint8Array([1]) },
      ),
  };
}

/** A server that sends the headers and then never the body, or no headers. */
function stalledServer(hasHeaders: boolean) {
  const reached = Promise.withResolvers<void>();
  const stopped = vi.fn();
  const fetch = (async (_url, init) => {
    const { signal } = init ?? {};
    const aborted = new Promise<never>((_resolve, reject) => {
      signal?.addEventListener("abort", () => {
        stopped();
        reject(signal.reason);
      });
    });
    aborted.catch(() => undefined);
    reached.resolve();
    if (!hasHeaders) return aborted;
    return new Response(
      new ReadableStream({
        start: (controller) =>
          void aborted.catch((error) => controller.error(error)),
      }),
    );
  }) as typeof globalThis.fetch;
  return { fetch, reached: reached.promise, stopped };
}

it.each([
  { owner: "view", hasHeaders: false },
  { owner: "view", hasHeaders: true },
  { owner: "background", hasHeaders: false },
  { owner: "background", hasHeaders: true },
] as const)(
  "stops the download when the $owner stops (headers received: $hasHeaders)",
  async ({ owner, hasHeaders }) => {
    const server = stalledServer(hasHeaders);
    const app = setup(server.fetch);
    const download = app.download();
    await server.reached;

    app[owner].abort();

    await expect(download).rejects.toMatchObject({ name: "AbortError" });
    expect(server.stopped).toHaveBeenCalledOnce();
  },
);

it("names the status of a refused download", async () => {
  const app = setup(
    async () => new Response(null, { status: 404, statusText: "Not Found" }),
  );

  await expect(app.download()).rejects.toThrow(
    "Failed to fetch PDF (404 Not Found)",
  );
});

it("finishes the upload of the user after the view closes", async () => {
  const sent = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<Response>();
  const app = setup(() => {
    sent.resolve();
    return answer.promise;
  });
  const upload = app.upload();
  await sent.promise;

  app.view.abort();
  answer.resolve(new Response());

  await expect(upload).resolves.toEqual({
    bucket: "uploads",
    temporaryUploadId: "1",
    storagePath: "1.pdf",
  });
});

it("names the status of a refused upload", async () => {
  const app = setup(async () => new Response("No", { status: 403 }));

  await expect(app.upload()).rejects.toThrow(
    "Failed to upload PDF source: 403",
  );
});
