import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { HttpNamedEntityIndexingRunnerService } from "./http-named-entity-indexing-runner-service";

type Received = { url?: string; authorization?: string; body: string };

describe("HttpNamedEntityIndexingRunnerService", () => {
  const closers: Array<() => void> = [];
  afterEach(() => {
    for (const close of closers.splice(0)) close();
  });

  async function setUp(statuses: number[]) {
    const received: Received[] = [];
    const server = createServer(async (request, response) => {
      let body = "";
      for await (const chunk of request) body += String(chunk);
      received.push({
        url: request.url,
        authorization: request.headers.authorization,
        body,
      });
      response.writeHead(statuses[received.length - 1] ?? 202).end("{}");
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    closers.push(() => server.close());
    const { port } = server.address() as AddressInfo;
    const service = new HttpNamedEntityIndexingRunnerService({
      serviceUrl: `http://127.0.0.1:${port}/`,
      authToken: "worker-token",
    });
    return {
      received,
      start: () => Effect.runPromise(service.start({ jobId: "job-1" })),
    };
  }

  it("names the job and repeats the request while the workers start", async () => {
    const { received, start } = await setUp([503, 202]);

    await start();

    expect(received).toHaveLength(2);
    expect(received[1]).toEqual({
      url: "/run/named-entity-indexing",
      authorization: "Bearer worker-token",
      body: JSON.stringify({ jobId: "job-1" }),
    });
  });

  it("reports a refused request at once", async () => {
    const { received, start } = await setUp([401]);

    await expect(start()).rejects.toThrow("status 401");
    expect(received).toHaveLength(1);
  });
});
