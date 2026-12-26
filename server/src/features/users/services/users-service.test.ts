import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Effect } from "effect";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { UsersService } from "./users-service";

afterEach(() => {
  vi.restoreAllMocks();
});

async function startImageServer(answer: (response: ServerResponse) => void) {
  const server = createServer((_request, response) => answer(response));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/image`;
}

const sendHeaders = (response: ServerResponse) => {
  response.writeHead(200, { "content-type": "image/png" });
  response.write("part of the image");
};

it.each([
  ["does not answer", () => undefined],
  ["stops in the middle of the image", sendHeaders],
])("ends the X profile images when the server %s", async (_case, answer) => {
  const startTimer = AbortSignal.timeout.bind(AbortSignal);
  const limit = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation((ms) => startTimer(ms / 50));
  const url = await startImageServer(answer);
  const service = new UsersService({ fetch });

  const results = await Promise.allSettled(
    [
      service.fetchRemoteXAvatarImage(url),
      service.fetchRemoteXBannerImage(url),
    ].map((image) => Effect.runPromise(image)),
  );

  expect(results).toMatchObject([
    { status: "rejected", reason: { name: "TimeoutError" } },
    { status: "rejected", reason: { name: "TimeoutError" } },
  ]);
  expect(limit.mock.calls).toEqual([[10_000], [10_000]]);
});
