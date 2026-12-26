import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import { startGateway } from "./test-storage-gateway";

const pdf = readFileSync(
  new URL(
    "../../page-interactions/testing/pdf-fixtures/2406.00693v2/source.pdf",
    import.meta.url,
  ),
);
const image = readFileSync(
  new URL(
    "../../tiktok/testing/post-detail-7603570874620382478.avatar-medium.jpg",
    import.meta.url,
  ),
);
const userId = "7d0c4d2c-6f3b-4c1b-9b0e-2f6a5c1d8e90";
const userImage = `images/images/${userId}/photo`;
const pendingPdf = `pdf-assets/pending/${userId}/paper.pdf`;
const body = "content-bodies/page.html";

function expectLog(
  messageIncludes: string,
  method: "error" | "warn" = "error",
) {
  const tracker = installExpectedConsoleCallTracker([
    { method, messageIncludes, minCalls: 1 },
  ]);
  onTestFinished(() => {
    tracker.assertExpectedCalls();
    tracker.restore();
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

describe("a client that leaves", () => {
  it("stops the read that waits for the store", async () => {
    const gateway = await startGateway({
      hold: ({ method }) => method === "GET",
    });
    const request = gateway.request("GET", `/object/${body}`);
    request.end();
    const read = await gateway.store.next(({ method }) => method === "GET");
    request.destroy();
    await read.closed;
  });

  it("stops the download of the stored bytes", async () => {
    const gateway = await startGateway({
      hold: ({ method }) => method === "GET",
    });
    const request = gateway.request("GET", `/object/${body}`);
    request.end();
    const read = await gateway.store.next(({ method }) => method === "GET");
    read.response.writeHead(200, { "content-length": pdf.length });
    read.response.write(pdf.subarray(0, 1000));
    const [response] = (await once(request, "response")) as [
      http.IncomingMessage,
    ];
    await once(response, "readable");
    request.destroy();
    await read.closed;
  });

  it("starts no image render", async () => {
    const gateway = await startGateway({
      hold: ({ method }) => method === "HEAD",
    });
    const request = gateway.request(
      "GET",
      `/render/image/authenticated/${userImage}?width=100`,
    );
    request.end();
    const head = await gateway.store.next(({ method }) => method === "HEAD");
    request.destroy();
    await settle();
    head.response.writeHead(200, { "content-length": image.length }).end();
    await settle();
    expect(gateway.worker.received).toEqual([]);
  });

  it("stops the image render", async () => {
    const gateway = await startGateway({
      hold: ({ path }) => path === "/image/render",
    });
    gateway.objects.set(userImage, { body: image, type: "image/jpeg" });
    const request = gateway.request(
      "GET",
      `/render/image/authenticated/${userImage}?width=100`,
    );
    request.end();
    const render = await gateway.worker.next(
      ({ path }) => path === "/image/render",
    );
    request.destroy();
    await render.closed;
  });

  it("ends the store write of an upload that is not complete", async () => {
    expectLog("[storage-gateway] request failed");
    expectLog("non-retryable streaming request", "warn");
    const gateway = await startGateway();
    const request = gateway.request("PUT", `/object/${body}`, {
      headers: { "content-length": pdf.length, "content-type": "text/html" },
    });
    request.write(pdf.subarray(0, 100_000));
    const write = await gateway.store.next(({ method }) => method === "PUT");
    request.destroy();
    await write.closed;
    expect(gateway.objects.size).toBe(0);
  }, 10_000);

  it("keeps an accepted upload and settles its quota one time", async () => {
    const gateway = await startGateway({
      hold: ({ method }) => method === "PUT",
    });
    const request = gateway.request("PUT", `/object/${pendingPdf}`, {
      headers: {
        "content-length": pdf.length,
        "content-type": "application/pdf",
      },
    });
    request.end(pdf);
    const write = await gateway.store.next(({ method }) => method === "PUT");
    request.destroy();
    await settle();
    write.response.writeHead(200).end();
    await vi.waitFor(() => expect(gateway.quota).toHaveLength(2));
    await settle();
    expect(gateway.quota).toEqual([
      expect.objectContaining({
        action: "reserve",
        key: pendingPdf,
        size: pdf.length,
      }),
      expect.objectContaining({
        action: "finish",
        success: true,
        reservationId: gateway.quota[0].reservationId,
      }),
    ]);
  });
});

describe("an accepted upload that fails after its client left", () => {
  it("is in the log and settles its quota one time", async () => {
    expectLog("[storage-gateway] request failed");
    const gateway = await startGateway({
      hold: ({ method }) => method === "PUT",
    });
    const request = gateway.request("PUT", `/object/${pendingPdf}`, {
      headers: {
        "content-length": pdf.length,
        "content-type": "application/pdf",
      },
    });
    request.end(pdf);
    const write = await gateway.store.next(({ method }) => method === "PUT");
    request.destroy();
    await settle();
    write.response.writeHead(403).end();
    await vi.waitFor(() => expect(gateway.quota).toHaveLength(2));
    await settle();
    expect(
      gateway.quota.map(({ action, success }) => [action, success]),
    ).toEqual([
      ["reserve", undefined],
      ["finish", false],
    ]);
  });
});

describe("a store that does not answer", () => {
  it("fails the read after the time limit of the other reads", async () => {
    expectLog("[storage-gateway] request failed");
    const gateway = await startGateway({
      hold: ({ method }) => method === "GET",
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => void vi.useRealTimers());
    const answer = gateway.send("GET", `/object/${body}`);
    const read = await gateway.store.next(({ method }) => method === "GET");
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await answer).status).toBe(500);
    await read.closed;
  }, 5_000);

  it("fails the inventory after the time limit of the other reads", async () => {
    expectLog("[storage-gateway] request failed");
    const createSignal = AbortSignal.timeout.bind(AbortSignal);
    const limits: number[] = [];
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((ms) => {
        limits.push(ms);
        return createSignal(ms / 100);
      });
    onTestFinished(() => timeout.mockRestore());
    const gateway = await startGateway({
      hold: ({ path }) => path.includes("list-type=2"),
      answerWorker: () => ({
        status: 200,
        body: { status: "inventory", userId, pdfIds: [] },
      }),
    });
    const answer = await gateway.send("PUT", `/object/${pendingPdf}`, {
      headers: { "content-type": "application/pdf" },
      body: pdf,
    });
    expect(answer.status).toBe(500);
    expect(limits.at(-1)).toBe(30_000);
    expect(gateway.objects.size).toBe(0);
  }, 5_000);
});

describe("a failed upload", () => {
  it("logs the store failure when the settlement fails too", async () => {
    expectLog("[storage-gateway] write failed");
    expectLog("[storage-gateway] request failed");
    const gateway = await startGateway({
      hold: ({ method }) => method === "PUT",
      answerWorker: ({ action }) =>
        action === "finish"
          ? { status: 503, body: { error: "Storage quota unavailable" } }
          : { status: 200, body: { status: "reserved" } },
    });
    const answer = gateway.send("PUT", `/object/${pendingPdf}`, {
      headers: { "content-type": "application/pdf" },
      body: pdf,
    });
    const write = await gateway.store.next(({ method }) => method === "PUT");
    write.response.writeHead(403).end();
    expect((await answer).status).toBe(500);
    expect(gateway.quota.at(-1)).toMatchObject({
      action: "finish",
      success: false,
      observed: [{ key: pendingPdf, size: 0 }],
    });
  });

  it("keeps the text of the store error out of the log", async () => {
    const detail = randomUUID();
    const gateway = await startGateway({
      asProcess: true,
      hold: ({ method }) => method === "PUT",
      answerWorker: ({ action }) =>
        action === "finish"
          ? { status: 503, body: {} }
          : { status: 200, body: { status: "reserved" } },
    });
    if (!("stop" in gateway)) throw new Error("No process");
    const answer = gateway.send("PUT", `/object/${pendingPdf}`, {
      headers: { "content-type": "application/pdf" },
      body: pdf,
    });
    const write = await gateway.store.next(({ method }) => method === "PUT");
    write.response
      .writeHead(403, {
        "content-type": "application/xml",
        "x-amz-request-id": "store-request",
      })
      .end(
        `<Error><Code>AccessDenied</Code><Message>${detail}</Message></Error>`,
      );
    expect((await answer).status).toBe(500);
    gateway.stop();
    await gateway.exited;
    const log = gateway.readLog();
    expect(log).toContain("write failed before its settlement failed");
    expect(log).toContain("name: 'AccessDenied'");
    expect(log).toContain("status: 403");
    expect(log).toContain("requestId: 'store-request'");
    expect(log).not.toContain(detail);
  });

  it("releases the memory of a file that is not a PDF", async () => {
    expectLog("cannot find startxref");
    expectLog("warning: ");
    const gateway = await startGateway();
    const mupdf = await import(
      pathToFileURL(
        createRequire(
          new URL(
            "../../../../services/railway/storage-gateway/package.json",
            import.meta.url,
          ),
        ).resolve("mupdf"),
      ).href
    );
    const release = vi.spyOn(mupdf.Buffer.prototype, "destroy");
    onTestFinished(() => release.mockRestore());
    const answer = await gateway.send("PUT", `/object/${pendingPdf}`, {
      headers: { "content-type": "application/pdf" },
      // The first part of the paper has no document, only the PDF markers.
      body: Buffer.concat([pdf.subarray(0, 600), Buffer.from("%%EOF")]),
    });
    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.body.toString()).message).toBe(
      "Invalid PDF or mismatched content type",
    );
    expect(release).toHaveBeenCalledOnce();
    expect(gateway.quota).toEqual([]);
  });
});

describe("the gateway process", () => {
  it.each([
    { name: "the service", asProcess: true },
    { name: "the self-hosted core", asProcess: "core" },
  ] as const)(
    "settles an upload of a client that left before $name stops",
    async ({ asProcess }) => {
      const gateway = await startGateway({
        asProcess,
        hold: ({ method }) => method === "PUT",
      });
      if (!("stop" in gateway)) throw new Error("No process");
      const request = gateway.request("PUT", `/object/${pendingPdf}`, {
        headers: {
          "content-length": pdf.length,
          "content-type": "application/pdf",
        },
      });
      request.end(pdf);
      const write = await gateway.store.next(({ method }) => method === "PUT");
      request.destroy();
      await settle();
      gateway.stop();
      await settle();
      write.response.writeHead(200).end();
      expect(await gateway.exited).toBe(0);
      expect(
        gateway.quota.map(({ action, success }) => [action, success]),
      ).toEqual([
        ["reserve", undefined],
        ["finish", true],
      ]);
    },
  );

  it("finishes each accepted answer of one connection before it closes it", async () => {
    const gateway = await startGateway({
      asProcess: true,
      hold: ({ method }) => method === "GET",
    });
    if (!("stop" in gateway)) throw new Error("No process");
    const pipeline = gateway.openPipeline();
    pipeline.get("/object/content-bodies/first.html");
    pipeline.get("/object/content-bodies/second.html");
    const first = await gateway.store.next(({ path }) =>
      path.includes("first"),
    );
    const second = await gateway.store.next(({ path }) =>
      path.includes("second"),
    );
    gateway.stop();
    await settle();
    first.response.writeHead(200, { "content-length": 9 }).end("body one.");
    await settle();
    second.response.writeHead(200, { "content-length": 9 }).end("body two.");

    const answers = await pipeline.closed;
    const [firstAnswer, secondAnswer] = answers.split("body one.");
    expect(firstAnswer).toContain("HTTP/1.1 200 OK");
    expect(firstAnswer).not.toMatch(/connection: close/i);
    expect(secondAnswer).toContain("HTTP/1.1 200 OK");
    expect(secondAnswer).toMatch(/connection: close/i);
    expect(secondAnswer).toMatch(/body two\.$/);
    expect(await gateway.exited).toBe(0);
  });

  it("takes no request that comes behind an accepted one after the stop", async () => {
    const gateway = await startGateway({
      asProcess: true,
      hold: ({ method }) => method === "GET",
    });
    if (!("stop" in gateway)) throw new Error("No process");
    const pipeline = gateway.openPipeline();
    pipeline.get("/object/content-bodies/first.html");
    const first = await gateway.store.next(({ path }) =>
      path.includes("first"),
    );
    gateway.stop();
    await settle();
    pipeline.get("/object/content-bodies/late.html");
    await settle();
    first.response.writeHead(200, { "content-length": 9 }).end("body one.");

    expect(await pipeline.closed).toMatch(/connection: close[^]*body one\.$/i);
    expect(await gateway.exited).toBe(0);
    expect(gateway.store.received).toHaveLength(1);
  });

  it("answers accepted requests, takes no new ones and stops", async () => {
    const gateway = await startGateway({
      asProcess: true,
      hold: ({ method }) => method === "GET",
    });
    if (!("stop" in gateway)) throw new Error("No process");
    const agent = new http.Agent({ keepAlive: true });
    onTestFinished(() => agent.destroy());
    const answer = gateway.send("GET", `/object/${body}`, { agent });
    const read = await gateway.store.next(({ method }) => method === "GET");
    gateway.stop();
    await settle();
    await expect(fetch(`${gateway.origin}/healthz`)).rejects.toThrow();
    read.response.writeHead(200, { "content-length": pdf.length }).end(pdf);
    expect((await answer).body.equals(pdf)).toBe(true);
    const answered = Date.now();
    expect(await gateway.exited).toBe(0);
    expect(Date.now() - answered).toBeLessThan(2_000);
  });

  it("closes a kept connection with its answer", async () => {
    const gateway = await startGateway({
      asProcess: true,
      hold: ({ method }) => method === "GET",
    });
    if (!("stop" in gateway)) throw new Error("No process");
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    onTestFinished(() => agent.destroy());
    const accepted = gateway.request("GET", `/object/${body}`, { agent });
    accepted.end();
    const next = once(accepted, "response").then(async ([response]) => {
      await response.toArray();
      // Directly on the same connection, before any timer of the gateway.
      const request = gateway.request("GET", "/status", { agent });
      const answered = once(request, "response").then(
        () => "answered",
        () => "refused",
      );
      request.end();
      return answered;
    });
    const read = await gateway.store.next(({ method }) => method === "GET");
    gateway.stop();
    await settle();
    read.response.writeHead(200, { "content-length": pdf.length }).end(pdf);
    expect(await next).toBe("refused");
    expect(await gateway.exited).toBe(0);
  });

  it("stops inside the time that the launcher gives", async () => {
    const gateway = await startGateway({
      asProcess: true,
      hold: ({ method }) => method === "GET",
    });
    if (!("stop" in gateway)) throw new Error("No process");
    const request = gateway.request("GET", `/object/${body}`);
    request.end();
    await gateway.store.next(({ method }) => method === "GET");
    gateway.stop();
    const stopped = await Promise.race([
      gateway.exited,
      new Promise((resolve) => setTimeout(resolve, 10_000, "running")),
    ]);
    expect(stopped).toBe(1);
    expect(gateway.readLog()).toBe(
      "[storage-gateway] stopped before all accepted requests finished\n",
    );
  }, 15_000);

  it("answers an address that is not a URL and goes on", async () => {
    const gateway = await startGateway({ asProcess: true });
    expect((await gateway.send("GET", "//")).status).toBe(500);
    expect((await fetch(`${gateway.origin}/healthz`)).status).toBe(200);
  }, 5_000);
});
