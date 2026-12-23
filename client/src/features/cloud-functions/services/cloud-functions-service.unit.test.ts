import { getEventListeners } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HOSTED_URL,
  json,
  LOCAL_URL,
  PUBLISHABLE_KEY,
  setUpCloudFunctionsService,
  type Reply,
} from "./test-fixtures/cloud-functions-service-setup";

afterEach(() => {
  vi.useRealTimers();
});

describe("CloudFunctionsService calls", () => {
  it("sends the input with the session token", async () => {
    const { service, requests, authorizations } = setUpCloudFunctionsService({
      signedIn: true,
      replies: [() => json({ status: "saved" })],
    });
    const input = { name: "one" } as never;
    expect(await service.callFunction("create-view", input)).toEqual({
      status: "saved",
    });
    expect(requests[0]?.url).toBe(`${HOSTED_URL}/api/v1/functions/create-view`);
    expect(await requests[0]?.json()).toEqual({ name: "one" });
    expect(authorizations()).toEqual(["Bearer old-token"]);
  });

  it("refreshes a rejected session token one time", async () => {
    const rejected = () => json({ message: "Invalid JWT" }, 401);
    const { service, reports, authorizations } = setUpCloudFunctionsService({
      signedIn: true,
      replies: [rejected, () => json({ ok: true }), rejected, rejected],
    });
    expect(await service.call("create-view", {} as never)).toEqual({
      ok: true,
    });
    expect(authorizations()).toEqual(["Bearer old-token", "Bearer new-token"]);
    expect(reports).toEqual([]);

    await expect(service.call("create-view", {} as never)).rejects.toThrow(
      "[CloudFunctionsService] create-view failed (401): Invalid JWT",
    );
    expect(authorizations()).toHaveLength(4);
    expect(reports).toMatchObject([
      { context: "[CloudFunctionsService] Function call failed: create-view" },
    ]);
  });

  it("does not refresh a token that the caller gave", async () => {
    const { service, reports, authorizations } = setUpCloudFunctionsService({
      signedIn: true,
      replies: [() => json({ message: "Invalid JWT" }, 401)],
    });
    await expect(
      service.callFunction("create-view", {} as never, {
        accessToken: "own-token",
      }),
    ).rejects.toThrow("Invalid JWT");
    expect(authorizations()).toEqual(["Bearer own-token"]);
    expect(reports).toEqual([]);
  });

  it("gives the server message, error code and provider to the caller", async () => {
    const { service } = setUpCloudFunctionsService({
      replies: [
        () =>
          json(
            { error: " No credits ", errorCode: "EMPTY", provider: "codex" },
            402,
          ),
        () => json({ errorCode: "ONLY_CODE", provider: "unknown" }, 400),
        () => new Response("x".repeat(600), { status: 500 }),
      ],
    });
    const call = () =>
      service
        .callFunction("create-view", {} as never)
        .catch((error: unknown) => error);

    expect(await call()).toMatchObject({
      message: "[CloudFunctionsService] create-view failed (402): No credits",
      errorCode: "EMPTY",
      provider: "codex",
      cause: { context: expect.any(Response) },
    });
    const onlyCode = await call();
    expect(onlyCode).toMatchObject({
      message: "[CloudFunctionsService] create-view failed (400)",
      errorCode: "ONLY_CODE",
    });
    expect(onlyCode).not.toHaveProperty("provider");
    expect(await call()).toMatchObject({
      message: `[CloudFunctionsService] create-view failed (500): ${"x".repeat(500)}`,
    });
  });

  it("explains a connection failure", async () => {
    const failure = new TypeError("Failed to fetch");
    const { service } = setUpCloudFunctionsService({
      replies: [
        () => {
          throw failure;
        },
      ],
    });
    await expect(
      service.callFunction("create-view", {} as never, { skipJwtCheck: true }),
    ).rejects.toMatchObject({
      message:
        "[CloudFunctionsService] create-view could not reach Memex. Check your internet connection and try again.",
      cause: failure,
    });
  });

  it("tells the compatibility handler, and reports when that handler fails", async () => {
    const envelope = {
      error: "memex_incompatible_client",
      errorCode: "extension_update_required",
      message: "Update the extension",
      blocked: true,
      componentToUpdate: "extension",
      clientVersion: "1.0.0",
      serverVersion: "2.0.0",
      protocolVersion: 1,
      minExtensionVersion: "2.0.0",
      maxExtensionVersion: null,
      recommendedExtensionVersion: "2.0.0",
      compatibilityRecordId: "record",
    };
    const received: unknown[] = [];
    const handlerError = new Error("handler failed");
    const { service, reports } = setUpCloudFunctionsService({
      replies: [() => json(envelope, 426)],
      deps: {
        onCompatibilityError: (value) => {
          received.push(value);
          throw handlerError;
        },
      },
    });
    await expect(
      service.callFunction("create-view", {} as never),
    ).rejects.toThrow("create-view failed (426): Update the extension");
    expect(received).toEqual([envelope]);
    expect(reports).toEqual([
      {
        error: handlerError,
        context: "Cloud function compatibility callback failed",
      },
    ]);
  });

  it("retries a local backend that is not ready", async () => {
    vi.useFakeTimers();
    const unavailable = () => json({ message: "name resolution failed" }, 503);
    const { service, requests } = setUpCloudFunctionsService({
      url: LOCAL_URL,
      replies: Array.from({ length: 6 }, () => unavailable),
    });
    const result = service
      .callFunction("create-view", {} as never)
      .catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(300 * (1 + 2 + 3 + 4 + 5) - 1);
    expect(requests).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests).toHaveLength(6);
    expect(await result).toMatchObject({
      message:
        "[CloudFunctionsService] create-view failed (503): Local Memex services are unavailable right now. Restart the local Memex backend and try again.",
    });
  });

  it("does not retry a hosted backend", async () => {
    const { service, requests } = setUpCloudFunctionsService({
      replies: [() => json({ message: "name resolution failed" }, 503)],
    });
    await expect(
      service.callFunction("create-view", {} as never),
    ).rejects.toThrow("create-view failed (503): name resolution failed");
    expect(requests).toHaveLength(1);
  });

  it("sends test headers directly, without a key for a local guest", async () => {
    const { service, requests } = setUpCloudFunctionsService({
      url: LOCAL_URL,
      replies: [() => new Response("plain")],
      deps: { getFunctionRequestHeaders: () => ({ "x-test": "1", empty: "" }) },
    });
    expect(await service.callFunction("create-view", {} as never)).toBe(
      "plain",
    );
    const headers = Object.fromEntries(requests[0]?.headers ?? []);
    expect(headers).toMatchObject({ "x-test": "1" });
    expect(Object.values(headers)).not.toContain(PUBLISHABLE_KEY);
    expect(headers).not.toHaveProperty("empty");
    expect(headers).not.toHaveProperty("authorization");
  });

  it("reads a stored favicon, and asks the function when that fails", async () => {
    const { service, requests, reports } = setUpCloudFunctionsService({
      replies: [
        () =>
          new Response(new Uint8Array([1, 2]), {
            headers: { "content-type": "image/webp" },
          }),
        () => {
          throw new Error("no storage");
        },
        () => json({ status: "error" }),
      ],
    });
    const url = `${HOSTED_URL}/api/v1/functions/public-image/images/favicons/example_com`;
    expect(await service.fetchFavicon({ domain: "example.com" })).toEqual({
      status: "success",
      domain: "example.com",
      favicon_url: url,
      mimeType: "image/webp",
      data: new Uint8Array([1, 2]),
    });
    expect(await service.fetchFavicon({ domain: "example.com" })).toEqual({
      status: "error",
    });
    expect(requests.map((request) => request.url)).toEqual([
      url,
      url,
      `${HOSTED_URL}/api/v1/functions/fetch-favicon`,
    ]);
    expect(reports).toMatchObject([{ context: "Reading a cached favicon" }]);
  });
});

describe("CloudFunctionsService warm-up", () => {
  it("sends the session token only for the search stream", async () => {
    const { service, authorizations } = setUpCloudFunctionsService({
      signedIn: true,
      replies: [() => json({}), () => json({})],
    });
    await service.warmUpFunction("stream-search", {} as never);
    await service.warmUpFunction("create-view", {} as never);
    expect(authorizations()).toEqual(["Bearer old-token", null]);
  });

  it("stops without an error when its caller stops", async () => {
    const waitForAbort: Reply = (request) =>
      new Promise((_resolve, reject) => {
        request.signal.addEventListener("abort", () =>
          reject(request.signal.reason),
        );
      });
    const { service, requests } = setUpCloudFunctionsService({
      replies: [waitForAbort, waitForAbort],
    });
    const caller = new AbortController();
    const warmUp = service.warmUpFunction("create-view", {} as never, {
      signal: caller.signal,
    });
    caller.abort();
    await warmUp;
    await service.warmUpFunction("create-view", {} as never, {
      signal: caller.signal,
    });
    expect(requests).toHaveLength(1);

    await expect(
      service.warmUpFunction("create-view", {} as never, { timeoutMs: 1 }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("releases the 5s timer and caller listener on caller abort and on default timeout", async () => {
    vi.useFakeTimers();
    const waitForAbort: Reply = (request) =>
      new Promise((_resolve, reject) => {
        request.signal.addEventListener("abort", () =>
          reject(request.signal.reason),
        );
      });
    const { service } = setUpCloudFunctionsService({
      replies: [waitForAbort, waitForAbort],
    });

    const caller = new AbortController();
    const abortedWarmUp = service.warmUpFunction("create-view", {} as never, {
      signal: caller.signal,
    });
    expect(vi.getTimerCount()).toBe(1);
    expect(getEventListeners(caller.signal, "abort")).toHaveLength(1);
    caller.abort();
    await abortedWarmUp;
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);

    const activeCaller = new AbortController();
    const timedOutWarmUp = service
      .warmUpFunction("create-view", {} as never, {
        signal: activeCaller.signal,
      })
      .catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await timedOutWarmUp).toMatchObject({
      name: "AbortError",
      message: expect.stringContaining("timed out after 5000ms"),
    });
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(activeCaller.signal, "abort")).toHaveLength(0);
  });

  it("times out cleanly during slow token resolution and ignores late token arrival", async () => {
    vi.useFakeTimers();
    const pendingToken = Promise.withResolvers<string | undefined>();
    const { service, requests } = setUpCloudFunctionsService({
      replies: [() => json({})],
      deps: { getAccessToken: () => pendingToken.promise },
    });

    const warmUp = service
      .warmUpFunction("stream-search", {} as never, { timeoutMs: 500 })
      .catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(500);
    expect(await warmUp).toMatchObject({
      name: "AbortError",
      message: expect.stringContaining("timed out after 500ms"),
    });
    expect(vi.getTimerCount()).toBe(0);

    pendingToken.resolve("late-token");
    await Promise.resolve();
    expect(requests).toHaveLength(0);
  });

  it("stops without error when caller aborts during stream-search token resolution", async () => {
    vi.useFakeTimers();
    const pendingToken = Promise.withResolvers<string | undefined>();
    const { service, requests } = setUpCloudFunctionsService({
      replies: [() => json({})],
      deps: { getAccessToken: () => pendingToken.promise },
    });

    const caller = new AbortController();
    const warmUp = service.warmUpFunction("stream-search", {} as never, {
      signal: caller.signal,
    });
    caller.abort();
    await warmUp;
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);

    pendingToken.resolve("late-token");
    await Promise.resolve();
    expect(requests).toHaveLength(0);
  });
});
