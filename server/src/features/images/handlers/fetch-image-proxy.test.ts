import { readFileSync } from "node:fs";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished } from "vitest";
import { runFunctionHandler } from "../../core/handlers/handler-effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { SafeOutboundRequestService } from "../../core/services/safe-outbound-request-service";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { FetchImageProxyLogic } from "../logic/fetch-image-proxy-logic";
import { ImagesService } from "../services/images-service";
import { fetchImageProxy, fetchImageProxyOptions } from "./fetch-image-proxy";

const image = readFileSync(
  new URL(
    "../../tiktok/testing/post-detail-7603570874620382478.avatar-medium.jpg",
    import.meta.url,
  ),
);
const IMAGE = "https://images.example.com/avatar.jpg";

function sendImage(response: ServerResponse) {
  response.writeHead(200, { "content-type": "image/jpeg" });
  response.end(image);
}

/** The real proxy in front of a local server that holds each answer. */
async function startImageSource() {
  const pending: ServerResponse[] = [];
  const waiting: Array<() => void> = [];
  let requests = 0;
  const server = createServer((_request, response) => {
    requests += 1;
    pending.push(response);
    waiting.shift()?.();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const imageProxyWorkflow = new FetchImageProxyLogic({
    images: new ImagesService({
      fetch,
      // The name resolves to a public address, and the local server answers.
      outbound: new SafeOutboundRequestService(
        (_url, init) => fetch(origin, init),
        async () => ["93.184.215.14"],
      ),
    }),
    functionsUrl: "",
  });
  return {
    requestCount: () => requests,
    /** The next held answer of the source. */
    async nextRequest(): Promise<ServerResponse> {
      if (pending.length === 0) {
        await new Promise<void>((resolve) => waiting.push(resolve));
      }
      return pending.shift()!;
    },
    call(url = IMAGE) {
      const controller = new AbortController();
      const result = runFunctionHandler({
        handler: fetchImageProxy,
        input: { url },
        deps: {
          request: new Request("https://memex.test/fetch-image-proxy", {
            method: "POST",
            signal: controller.signal,
          }),
          getApiUrl: () => "https://memex.test",
          imageProxyWorkflow,
        } as unknown as FunctionHandlerDeps,
        options: fetchImageProxyOptions,
      });
      // A test can end before it reads a result that it does not need.
      void Promise.resolve(result).catch(() => undefined);
      return { result, leave: () => controller.abort() };
    },
  };
}

it("releases a caller that leaves and keeps the shared download for the others", async () => {
  const source = await startImageSource();
  const first = source.call();
  const answer = await source.nextRequest();
  const second = source.call();

  first.leave();
  await expect(first.result).rejects.toBeInstanceOf(RequestCancelledError);

  sendImage(answer);
  await expect(second.result).resolves.toEqual({
    bytesBase64: image.toString("base64"),
    mimeType: "image/jpeg",
  });
  expect(source.requestCount()).toBe(1);
});

it("finishes the download for the cache when every caller leaves", async () => {
  const source = await startImageSource();
  const only = source.call();
  const answer = await source.nextRequest();
  only.leave();
  await expect(only.result).rejects.toBeInstanceOf(RequestCancelledError);

  const later = source.call();
  sendImage(answer);
  await expect(later.result).resolves.toMatchObject({ mimeType: "image/jpeg" });
  await expect(source.call().result).resolves.toMatchObject({
    mimeType: "image/jpeg",
  });
  expect(source.requestCount()).toBe(1);
});

it("gives a source failure to every waiting caller and asks again later", async () => {
  const source = await startImageSource();
  const callers = [source.call(), source.call()];
  const failure = await source.nextRequest();
  failure.writeHead(503, "Service Unavailable");
  failure.end();
  for (const { result } of callers) {
    await expect(result).rejects.toThrow(
      "Failed to fetch image: Service Unavailable",
    );
  }

  const retry = source.call();
  sendImage(await source.nextRequest());
  await expect(retry.result).resolves.toMatchObject({ mimeType: "image/jpeg" });
  expect(source.requestCount()).toBe(2);
});

it("counts a download without callers against the limit of 32", async () => {
  const source = await startImageSource();
  const callers = Array.from({ length: 32 }, (_, index) =>
    source.call(`${IMAGE}?size=${index}`),
  );
  for (const { leave, result } of callers) {
    leave();
    await expect(result).rejects.toBeInstanceOf(RequestCancelledError);
  }
  await expect(source.call(`${IMAGE}?size=32`).result).rejects.toThrow(
    "Image proxy is busy",
  );
});
