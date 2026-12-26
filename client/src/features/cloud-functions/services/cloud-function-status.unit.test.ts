import type {
  CloudFunctionMap,
  CloudFunctionsServiceInterface,
} from "@app/common/features/cloud-functions/services/types";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  json,
  setUpCloudFunctionsService,
} from "./test-fixtures/cloud-functions-service-setup";

const migration = "self-serve-user-data-migration";
const sync = "manage-x-sync";

describe.each([sync, migration] as const)("%s status", (name) => {
  it("rejects cancellation before dispatch", async () => {
    const { service, requests } = setUpCloudFunctionsService();
    const signal = AbortSignal.abort();
    await expect(
      service.callFunction(name, { action: "status" }, { signal }),
    ).rejects.toBe(signal.reason);
    expect(requests).toHaveLength(0);
  });

  it("aborts the HTTP request without reporting a failure", async () => {
    const sent = Promise.withResolvers<Request>();
    const response = Promise.withResolvers<Response>();
    const { service, reports } = setUpCloudFunctionsService({
      replies: [
        (request) => {
          sent.resolve(request);
          return response.promise;
        },
      ],
    });
    const caller = new AbortController();
    const read = service.callFunction(
      name,
      { action: "status" },
      {
        signal: caller.signal,
        captureError: true,
        accessToken: name === sync ? "token" : undefined,
      },
    );
    const request = await sent.promise;
    caller.abort();
    response.resolve(new Response());
    expect(request.signal.aborted).toBe(true);
    await expect(read).rejects.toBe(caller.signal.reason);
    expect(reports).toHaveLength(0);
  });
});

it("keeps the status response, authorization and error paths", async () => {
  const { service, authorizations, reports } = setUpCloudFunctionsService({
    replies: [
      () => json({ status: null }),
      () => new Response(null, { status: 403 }),
    ],
  });
  const cloud: CloudFunctionsServiceInterface = service;
  const { signal } = new AbortController();
  const read = cloud.callFunction(migration, { action: "status" }, { signal });
  expectTypeOf(read).toEqualTypeOf<
    Promise<CloudFunctionMap[typeof migration]["output"]>
  >();
  await expect(read).resolves.toEqual({ status: null });
  const denied = cloud.callFunction(
    sync,
    { action: "status" },
    {
      signal,
      accessToken: "token",
      captureError: true,
    },
  );
  expectTypeOf(denied).toEqualTypeOf<
    Promise<CloudFunctionMap[typeof sync]["output"]>
  >();
  await expect(denied).rejects.toThrow();
  expect(authorizations()[1]).toBe("Bearer token");
  expect(reports).toHaveLength(1);
});

it("ignores signals on writes and unrecognized actions from untyped callers", async () => {
  const { service, requests } = setUpCloudFunctionsService({
    replies: Array.from({ length: 4 }, () => () => new Response()),
  });
  const options = { signal: AbortSignal.abort(), captureError: true };
  // @ts-expect-error Disconnect must finish after teardown.
  await service.callFunction(sync, { action: "disconnect" }, options);
  // @ts-expect-error Dismiss must finish after teardown.
  await service.callFunction(migration, { action: "dismiss" }, options);
  // @ts-expect-error Only known reads may use a signal.
  await service.callFunction(sync, { action: "unknown" }, options);
  const mixed = { action: "status", firebaseIdToken: "token" } as const;
  // @ts-expect-error Extra write fields do not form a status-only request.
  await service.callFunction(migration, mixed, options);
  expect(requests).toHaveLength(4);
  expect(requests.every((request) => !request.signal.aborted)).toBe(true);
});

it("requires callers to narrow mixed actions", async () => {
  const { service, requests } = setUpCloudFunctionsService({
    replies: [() => new Response()],
  });
  const cloud: CloudFunctionsServiceInterface = service;
  function submit(input: CloudFunctionMap[typeof sync]["input"]) {
    const options = { signal: AbortSignal.abort() };
    // @ts-expect-error The input could be a write.
    return cloud.callFunction(sync, input, options);
  }
  await submit({ action: "activity" });
  expect(requests).toHaveLength(1);
});

it("keeps the checked action while waiting for authentication", async () => {
  const token = Promise.withResolvers<string | undefined>();
  const { service, requests } = setUpCloudFunctionsService({
    deps: { getAccessToken: () => token.promise },
    replies: [() => new Response()],
  });
  const input = { action: "status" } as const;
  const read = service.callFunction(sync, input, {
    signal: new AbortController().signal,
  });
  Object.assign(input, { action: "disconnect" });
  token.resolve(undefined);
  await read;
  expect(await requests[0]?.json()).toEqual({ action: "status" });
});
