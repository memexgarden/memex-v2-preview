import type { SaveContentUrlOutput } from "@app/common/features/page-interactions/handlers/types";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  HOSTED_URL,
  LOCAL_URL,
  json,
  setUpCloudFunctionsService,
} from "./test-fixtures/cloud-functions-service-setup";

afterEach(() => {
  vi.useRealTimers();
});

describe("Cloud function read cancellation", () => {
  it("rejects before token lookup or dispatch when already cancelled", async () => {
    const getAccessToken = vi.fn(async () => undefined);
    const { service, requests, reports } = setUpCloudFunctionsService({
      deps: { getAccessToken },
    });
    const caller = new AbortController();
    caller.abort();
    await expect(
      service.callFunction(
        "search-named-entity-filter-options",
        {},
        {
          signal: caller.signal,
          captureError: true,
        },
      ),
    ).rejects.toBe(caller.signal.reason);
    expect(getAccessToken).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
    expect(reports).toHaveLength(0);
  });

  it("stops waiting for a configured token without sending a late request", async () => {
    const token = Promise.withResolvers<string | undefined>();
    const { service, requests, reports } = setUpCloudFunctionsService({
      deps: { getAccessToken: () => token.promise },
    });
    const caller = new AbortController();
    const read = service.callFunction(
      "search-content",
      {},
      {
        signal: caller.signal,
        captureError: true,
      },
    );
    caller.abort();
    await expect(read).rejects.toBe(caller.signal.reason);
    token.resolve(undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(requests).toHaveLength(0);
    expect(reports).toHaveLength(0);
  });

  it.each([
    [HOSTED_URL, false],
    [HOSTED_URL, true],
    [LOCAL_URL, false],
    [LOCAL_URL, true],
    ["https://self-hosted.example", false],
    ["https://self-hosted.example", true],
  ] as const)("aborts HTTP at %s with direct fetch %s", async (url, direct) => {
    const sent = Promise.withResolvers<Request>();
    const response = Promise.withResolvers<Response>();
    const { service, reports, requests } = setUpCloudFunctionsService({
      url,
      deps:
        direct && url === LOCAL_URL
          ? { getFunctionRequestHeaders: () => ({ "x-test": "1" }) }
          : {},
      replies: [
        (request) => {
          sent.resolve(request);
          return response.promise;
        },
      ],
    });
    const caller = new AbortController();
    const read = service.callFunction(
      "search",
      {},
      {
        signal: caller.signal,
        skipJwtCheck: direct && url !== LOCAL_URL,
        captureError: true,
      },
    );
    const request = await sent.promise;
    expect(request.headers.has("x-client-info")).toBe(!direct);
    caller.abort();
    expect(request.signal.aborted).toBe(true);
    await expect(read).rejects.toBe(caller.signal.reason);
    response.resolve(new Response(null, { status: 401 }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(requests).toHaveLength(1);
    expect(reports).toHaveLength(0);
  });

  it.each([true, false])(
    "stops waiting for a response body with direct fetch %s",
    async (direct) => {
      const parsing = Promise.withResolvers<void>();
      const body = Promise.withResolvers<void>();
      const { service, reports } = setUpCloudFunctionsService({
        replies: [
          () =>
            new Response(
              new ReadableStream<Uint8Array>(
                {
                  async pull(controller) {
                    parsing.resolve();
                    await body.promise;
                    controller.close();
                  },
                },
                { highWaterMark: 0 },
              ),
            ),
        ],
      });
      const caller = new AbortController();
      const read = service.callFunction(
        "search",
        {},
        {
          signal: caller.signal,
          skipJwtCheck: direct,
          captureError: true,
        },
      );
      await parsing.promise;
      caller.abort();
      await expect(read).rejects.toBe(caller.signal.reason);
      body.resolve();
      expect(reports).toHaveLength(0);
    },
  );

  it("preserves the token failure for the caller and error reporting", async () => {
    const failure = new Error("Session unavailable");
    const { service, reports, requests } = setUpCloudFunctionsService({
      deps: { getAccessToken: () => Promise.reject(failure) },
    });
    await expect(
      service.callFunction("search", {}, { captureError: true }),
    ).rejects.toBe(failure);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.error).toBe(failure);
    expect(requests).toHaveLength(0);
  });

  it("leaves a shared refresh running and never retries the cancelled read", async () => {
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const { service, requests, reports } = setUpCloudFunctionsService({
      signedIn: true,
      beforeRefresh: () => {
        started.resolve();
        return finish.promise;
      },
      replies: [
        () => new Response(null, { status: 401 }),
        () => new Response(),
      ],
    });
    const caller = new AbortController();
    const read = service.callFunction(
      "search",
      {},
      {
        signal: caller.signal,
        captureError: true,
      },
    );
    await started.promise;
    caller.abort();
    await expect(read).rejects.toBe(caller.signal.reason);
    const next = service.callFunction("get-current-user-settings", {});
    finish.resolve();
    await next;
    expect(requests).toHaveLength(2);
    expect(requests[1]?.url).toContain("/get-current-user-settings");
    expect(requests[1]?.headers.get("authorization")).not.toBe(
      requests[0]?.headers.get("authorization"),
    );
    expect(reports).toHaveLength(0);
  });

  it("stops the local retry delay", async () => {
    vi.useFakeTimers();
    const { service, requests, reports } = setUpCloudFunctionsService({
      url: LOCAL_URL,
      replies: [() => new Response(null, { status: 503 })],
    });
    const caller = new AbortController();
    const read = service.callFunction(
      "search",
      {},
      {
        signal: caller.signal,
        captureError: true,
      },
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(requests).toHaveLength(1);
    caller.abort();
    await expect(read).rejects.toBe(caller.signal.reason);
    expect(vi.getTimerCount()).toBe(0);
    await vi.runAllTimersAsync();
    expect(requests).toHaveLength(1);
    expect(reports).toHaveLength(0);
  });

  it("does not report an obsolete compatibility error after parsing", async () => {
    const parsing = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const onCompatibilityError = vi.fn();
    const response = json(
      {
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
      },
      426,
    );
    const clone = response.clone();
    vi.spyOn(response, "clone").mockReturnValue(clone);
    const parse = clone.json.bind(clone);
    vi.spyOn(clone, "json").mockImplementation(async () => {
      parsing.resolve();
      await finish.promise;
      return parse();
    });
    const { service, reports } = setUpCloudFunctionsService({
      deps: { onCompatibilityError },
      replies: [() => response],
    });
    const caller = new AbortController();
    const read = service.callFunction(
      "search",
      {},
      {
        signal: caller.signal,
        captureError: true,
      },
    );
    await parsing.promise;
    caller.abort();
    await expect(read).rejects.toBe(caller.signal.reason);
    finish.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onCompatibilityError).not.toHaveBeenCalled();
    expect(reports).toHaveLength(0);
  });

  it.each(["getAuthClient", "getFunctionRequestHeaders", "getFunctionsUrl"])(
    "reports synchronous %s failures once",
    async (method) => {
      const failure = new Error("Client unavailable");
      const { service, reports, requests } = setUpCloudFunctionsService({
        url: LOCAL_URL,
        deps: {
          [method]: () => {
            throw failure;
          },
        },
      });
      await expect(
        service.callFunction("search", {}, { captureError: true }),
      ).rejects.toBe(failure);
      expect(reports).toHaveLength(1);
      expect(reports[0]?.error).toBe(failure);
      expect(requests).toHaveLength(0);
    },
  );

  it.each(["fetch-tweet", "fetch-youtube-transcript"] as const)(
    "finishes %s because it can save content or bill the user",
    async (name) => {
      const { service, requests } = setUpCloudFunctionsService({
        replies: [() => new Response()],
      });
      const options = { captureError: true, signal: AbortSignal.abort() };
      const input =
        name === "fetch-tweet"
          ? { tweetId: "123" }
          : { videoId: "video", language: "en", source: "audio" as const };
      // @ts-expect-error These operations can write even though their names say fetch.
      await service.callFunction(name, input, options);
      expect(requests).toHaveLength(1);
      expect(requests[0]?.signal.aborted).toBe(false);
    },
  );

  it("finishes writes even when an untyped caller supplies an aborted signal", async () => {
    const { service, requests } = setUpCloudFunctionsService({
      replies: [() => new Response(), () => new Response()],
    });
    const caller = new AbortController();
    caller.abort();
    const options = { captureError: true, signal: caller.signal };
    // @ts-expect-error Rule W excludes writes from cancellation.
    await service.callFunction("create-billing-portal", {}, options);
    const input = { data: { url: HOSTED_URL } };
    // @ts-expect-error The save overload must reject a signal too.
    const save = service.callFunction("save-content-entity", input, options);
    expectTypeOf(save).toEqualTypeOf<Promise<SaveContentUrlOutput>>();
    await save;
    expect(requests).toHaveLength(2);
    expect(requests.every((request) => !request.signal.aborted)).toBe(true);
  });
});
