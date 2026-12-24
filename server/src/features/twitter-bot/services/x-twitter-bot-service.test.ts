import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { backendLogger } from "../../core/live/backend-logger";
import { Effect, Fiber } from "effect";
import { afterEach, expect, it } from "vitest";
import { XTwitterBotService } from "./x-twitter-bot-service";

const servers: Server[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

async function createService(
  answer: RequestListener,
  requestTimeoutMs?: number,
) {
  const server = createServer(answer);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return new XTwitterBotService({
    logger: backendLogger,
    webhookSecret: "secret",
    apiKey: "key",
    apiKeySecret: "key-secret",
    accessToken: "token",
    accessTokenSecret: "token-secret",
    apiBaseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    requestTimeoutMs,
  });
}

const post = { text: "Hello", inReplyToTweetId: "1" };

it("finishes a sent post when its caller stops", async () => {
  const requests: string[] = [];
  let answerPost = () => {};
  const service = await createService((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    answerPost = () => response.end(JSON.stringify({ data: { id: " 99 " } }));
  });
  const posts: string[] = [];
  const fiber = Effect.runFork(
    service.createPost(post).pipe(
      Effect.tap(({ id }) => Effect.sync(() => posts.push(id))),
      Effect.uninterruptible,
    ),
  );
  await expect.poll(() => requests.length).toBe(1);

  const stopped = Effect.runPromise(Fiber.interrupt(fiber));
  answerPost();
  await stopped;

  expect(posts).toEqual(["99"]);
  expect(requests).toEqual(["POST /2/tweets"]);
});

it("fails with the answer of X when X refuses the post", async () => {
  const service = await createService((_request, response) => {
    response.statusCode = 403;
    response.end("duplicate");
  });

  expect(
    await Effect.runPromise(Effect.flip(service.createPost(post))),
  ).toEqual(new Error("Failed to create X post (status 403): duplicate"));
});

it("fails with the time limit when X does not answer", async () => {
  const service = await createService(() => {}, 20);

  expect(
    await Effect.runPromise(Effect.flip(service.createPost(post))),
  ).toEqual(new Error("Twitter bot createPost request timed out after 20ms"));
});
