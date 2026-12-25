import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { ObjectStorageService } from "@app/common/features/object-storage/services/object-storage-service";
import { Effect, Fiber } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { SocialStorage } from "../storage/social-storage";
import { uploadRemoteImageAssetFromSources } from "./remote-image-assets";

const ORIGINAL = new Uint8Array([1]);

/** The HTTP side of the object storage, which holds the answer of `held`. */
async function startObjectStorage(held: string) {
  const requests: string[] = [];
  const reached = Promise.withResolvers<ServerResponse>();
  const server = createServer(async (request: IncomingMessage, response) => {
    const kind = request.url!.includes("/render/") ? "transform" : "object";
    const name = `${request.method} ${kind}`;
    requests.push(name);
    for await (const _chunk of request);
    if (name === held) reached.resolve(response);
    else response.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const storage = new SocialStorage({
    objectStorage: new ObjectStorageService({
      fetch,
      publicOrigin: `http://127.0.0.1:${port}`,
      serviceKey: "service",
    }),
  });
  return { requests, reached: reached.promise, storage };
}

const copyImage = (storage: SocialStorage) =>
  uploadRemoteImageAssetFromSources(
    {
      service: {
        fetchRemoteImageAsset: () =>
          Effect.succeed({ bytes: ORIGINAL, contentType: "image/png" }),
      },
      storage,
    },
    {
      sourceUrls: ["https://a.test/1.png", "https://a.test/2.png"],
      assetPath: "social/a",
      processing: { format: "webp" },
    },
  );

it.each<
  [
    string,
    string,
    (storage: SocialStorage) => Effect.Effect<unknown, unknown>,
    string[],
  ]
>([
  [
    "the look for a stored image",
    "GET object",
    (storage) => storage.hasImageAsset({ assetPath: "social/a" }),
    ["GET object"],
  ],
  [
    "the processed image",
    "GET transform",
    copyImage,
    ["POST object", "GET transform"],
  ],
])(
  "ends the download of %s with its caller",
  async (_name, held, run, expected) => {
    const { requests, reached, storage } = await startObjectStorage(held);
    const fiber = Effect.runFork(run(storage));
    const response = await reached;
    const closed = once(response, "close");
    await Effect.runPromise(Fiber.interrupt(fiber));
    await closed;
    expect(response.writableFinished).toBe(false);
    expect(requests).toEqual(expected);
  },
);

it("finishes an upload that started, and then stops", async () => {
  const { requests, reached, storage } =
    await startObjectStorage("POST object");
  const fiber = Effect.runFork(copyImage(storage));
  const response = await reached;
  const stopped = Effect.runPromise(Fiber.interrupt(fiber));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(response.destroyed).toBe(false);
  response.end("{}");
  await stopped;
  expect(response.writableFinished).toBe(true);
  // No processing, and no try with the second source.
  expect(requests).toEqual(["POST object"]);
});
