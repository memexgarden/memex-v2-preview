import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { PdfIngestionRunnerService } from "./pdf-ingestion-runner-service";

const input = { userId: "user-1", sourceUrl: "https://arxiv.org/pdf/1.pdf" };
const result = { contentEntityId: "paper", isNew: true, jobId: "job-1" };

async function setUp(answer: RequestListener, timeoutMs?: number) {
  const requests: Array<{ url?: string; authorization?: string }> = [];
  const server = createServer((request, response) => {
    const { url, headers } = request;
    requests.push({ url, authorization: headers.authorization });
    answer(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const service = new PdfIngestionRunnerService({
    serviceUrl: `http://127.0.0.1:${port}/`,
    authToken: "worker-token",
    timeoutMs,
  });
  return { requests, service };
}

/** Answers with one status after the other. */
function answerWith(...answers: Array<[status: number, body: unknown]>) {
  let next = 0;
  return ((_request, response) => {
    const [status, body] = answers[next++]!;
    response.writeHead(status).end(JSON.stringify(body));
  }) satisfies RequestListener;
}

describe("PdfIngestionRunnerService", () => {
  it("repeats the request while the worker cannot read the upload", async () => {
    const { requests, service } = await setUp(
      answerWith([500, { error: "Object not found" }], [200, { result }]),
    );

    await expect(service.initializePdfSource(input)).resolves.toEqual(result);

    expect(requests).toEqual(
      Array.from({ length: 2 }, () => ({
        url: "/pdf/initialize",
        authorization: "Bearer worker-token",
      })),
    );
  });

  it("gives up after three failures of the worker", async () => {
    const failure: [number, unknown] = [503, { error: "starting" }];
    const { requests, service } = await setUp(
      answerWith(failure, failure, failure),
    );

    await expect(service.initializePdfSource(input)).rejects.toThrow(
      'Failed to initialize PDF ingestion (status 503): {"error":"starting"}',
    );
    expect(requests).toHaveLength(3);
  });

  it.each([
    [
      [400, { error: "bad" }],
      "Failed to initialize PDF ingestion (status 400)",
    ],
    [[200, { ok: false, error: "No pages" }], "No pages"],
    [[200, {}], "PDF ingestion worker returned no result"],
  ] as Array<[[number, unknown], string]>)(
    "reports the answer %j at once",
    async (answer, message) => {
      const { requests, service } = await setUp(answerWith(answer));

      await expect(service.initializePdfSource(input)).rejects.toThrow(message);
      expect(requests).toHaveLength(1);
    },
  );

  it("reports missing credits", async () => {
    const { service } = await setUp(answerWith([402, {}]));

    await expect(service.initializePdfSource(input)).rejects.toBeInstanceOf(
      SaveInsufficientCreditsError,
    );
  });

  it("ends a request that the worker does not answer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => void vi.useRealTimers());
    const arrived = Promise.withResolvers<void>();
    const { requests, service } = await setUp(() => arrived.resolve(), 100);

    const failure = expect(service.initializePdfSource(input)).rejects.toThrow(
      "PDF ingestion worker did not answer in time",
    );
    // The limit ends only after the request arrived, on a slow machine also.
    await arrived.promise;
    await vi.advanceTimersByTimeAsync(100);
    await failure;
    expect(requests).toHaveLength(1);
  });

  it("ends the request with the signal of its caller", async () => {
    const stop = new AbortController();
    let closed: Promise<unknown> | undefined;
    const { service } = await setUp((request) => {
      closed = new Promise((resolve) => request.socket.on("close", resolve));
      stop.abort();
    });

    await expect(
      service.initializePdfSource(input, { signal: stop.signal }),
    ).rejects.toBeInstanceOf(RequestCancelledError);
    await closed;
  });
});
