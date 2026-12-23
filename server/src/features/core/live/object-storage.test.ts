import { once } from "node:events";
import { createServer } from "node:http";
import { Effect, Fiber } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { openObjectStorage } from "./object-storage";

/** Sends the first bytes of each answer and holds the rest open. */
async function setup() {
  const answered = Promise.withResolvers<AbortSignal | null | undefined>();
  const closed = Promise.withResolvers<void>();
  let requests = 0;
  const server = createServer((_request, response) => {
    requests += 1;
    response.on("close", () => closed.resolve());
    response.writeHead(200, { "content-type": "application/json" });
    response.write("{");
  });
  server.listen(0, "127.0.0.1");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No HTTP port");
  const { objectStorage: storage } = openObjectStorage({
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      answered.resolve(init?.signal);
      return response;
    },
    publicOrigin: `http://127.0.0.1:${address.port}`,
    serviceKey: "key",
  });
  return { storage, answered, closed, countRequests: () => requests };
}

const object = { bucket: "images", path: "avatars/one" };

it.each(["download", "signed URL"] as const)(
  "closes the connection of an interrupted %s read",
  async (read) => {
    const { storage, answered, closed } = await setup();
    const fiber = Effect.runFork<unknown, unknown>(
      read === "download"
        ? storage.downloadEffect(object)
        : storage.createSignedUrlEffect({ ...object, expiresIn: 60 }),
    );
    const signal = await answered.promise;
    // The client now reads the body, which the server holds open.
    await new Promise((resolve) => setImmediate(resolve));
    await Effect.runPromise(Fiber.interrupt(fiber));
    expect(signal?.aborted).toBe(true);
    await closed.promise;
  },
);

it("returns a failure without a request for a relative object path", async () => {
  const { storage, countRequests } = await setup();
  const relative = { bucket: "images", path: "avatars/../secret" };
  const results = await Effect.runPromise(
    Effect.all([
      Effect.result(storage.downloadEffect(relative)),
      Effect.result(
        storage.createSignedUrlEffect({ ...relative, expiresIn: 60 }),
      ),
    ]),
  );
  for (const result of results) {
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { message: "Invalid storage object path" },
    });
  }
  await expect(
    storage.upload({ ...relative, body: "x", contentType: "text/plain" }),
  ).rejects.toThrow("Invalid storage object path");
  await expect(storage.createSignedUploadUrl(relative)).rejects.toThrow(
    "Invalid storage object path",
  );
  expect(countRequests()).toBe(0);
});
