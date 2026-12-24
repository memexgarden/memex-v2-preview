import { expect, it, vi } from "vitest";
import {
  json,
  setUpCloudFunctionsService,
} from "./test-fixtures/cloud-functions-service-setup";

const INCOMPATIBLE = {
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

it("does not keep a stopped stream waiting for the session", async () => {
  const caller = new AbortController();
  const { service, requests, reports } = setUpCloudFunctionsService({
    deps: { getAccessToken: () => new Promise(() => {}) },
  });
  const opening = service.streamCall("chat" as never, {} as never, {
    signal: caller.signal,
  });
  caller.abort();

  await expect(opening).rejects.toBe(caller.signal.reason);
  expect(requests).toEqual([]);
  expect(reports).toEqual([]);
}, 2_000);

it("shows no update notice for a stream that stopped while its error arrived", async () => {
  const caller = new AbortController();
  const onCompatibilityError = vi.fn(async () => {});
  const reading = Promise.withResolvers<void>();
  const rest = Promise.withResolvers<void>();
  const { service, reports } = setUpCloudFunctionsService({
    deps: { onCompatibilityError },
    replies: [
      () =>
        new Response(
          new ReadableStream({
            async pull(controller) {
              reading.resolve();
              await rest.promise;
              controller.enqueue(await json(INCOMPATIBLE).bytes());
              controller.close();
            },
          }),
          { status: 426, headers: { "content-type": "application/json" } },
        ),
    ],
  });
  const opening = service
    .streamCall("chat" as never, {} as never, { signal: caller.signal })
    .catch((error: unknown) => error);
  await reading.promise;
  caller.abort();
  rest.resolve();
  await opening;
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(onCompatibilityError).not.toHaveBeenCalled();
  expect(reports).toEqual([]);
});

it("shows the update notice of a stream that its caller still wants", async () => {
  const onCompatibilityError = vi.fn(async () => {});
  const { service, reports } = setUpCloudFunctionsService({
    deps: { onCompatibilityError },
    replies: [() => json(INCOMPATIBLE, 426)],
  });

  await expect(
    service.streamCall("chat" as never, {} as never),
  ).rejects.toMatchObject({ errorCode: "extension_update_required" });
  expect(onCompatibilityError).toHaveBeenCalledTimes(1);
  expect(reports).toHaveLength(1);
});
