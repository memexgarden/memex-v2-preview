/** What the background tells the person, and what it puts in the error report. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  LAB_ID,
  LAB_ORIGIN,
  TEAM_ID,
  TEAM_ORIGIN,
  createBackendProfileRuntime,
  disposeBackendProfileRuntime,
  endExtensionLocks,
} from "./test-backend-profile-runtime";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { discoverServer } from "../discover-server";
import { instanceDiscovery } from "./test-extension-browser";

let runtime: ReturnType<typeof createBackendProfileRuntime>;

beforeEach(() => {
  runtime = createBackendProfileRuntime();
  runtime.startBackground();
  runtime.addServer(TEAM_ORIGIN, TEAM_ID);
});

afterEach(async () => {
  await endExtensionLocks();
  disposeBackendProfileRuntime();
});

const answer = (body: string | object, status = 200) =>
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
      }),
  );

const NOT_MEMEX = "team.example is not a Memex server. Check the address.";
const NO_ACCESS =
  "team.example did not allow access. Check the address, or ask the person who runs the server for help.";

it.each([
  {
    site: "a website without the page",
    body: "Not found",
    status: 404,
    error: NOT_MEMEX,
    report: { code: "DISCOVERY_REFUSED", status: 404 },
  },
  {
    site: "a server behind a password",
    body: "Authorization required",
    status: 401,
    error: NO_ACCESS,
    report: { code: "DISCOVERY_NO_ACCESS", status: 401 },
  },
  {
    site: "a server that refuses the request",
    body: "Forbidden",
    status: 403,
    error: NO_ACCESS,
    report: { code: "DISCOVERY_NO_ACCESS", status: 403 },
  },
  {
    site: "a website that answers every address with a page",
    body: "<!doctype html><title>Shop</title>",
    error: NOT_MEMEX,
    report: {
      code: "DISCOVERY_NOT_JSON",
      cause: expect.objectContaining({ name: "SyntaxError" }),
    },
  },
  {
    site: "a website that answers with other data",
    body: { name: "Shop" },
    error: NOT_MEMEX,
    report: {
      code: "DISCOVERY_OTHER_JSON",
      cause: expect.objectContaining({ issues: expect.any(Array) }),
    },
  },
  {
    site: "a server with a problem",
    body: "Bad gateway",
    status: 502,
    error: "team.example has a problem at the moment. Try again later.",
    report: { code: "DISCOVERY_SERVER_PROBLEM", status: 502 },
  },
  {
    site: "a server with an unknown format",
    body: { ...instanceDiscovery(TEAM_ORIGIN, TEAM_ID), schemaVersion: 3 },
    error:
      "team.example is a Memex server, but this version of Memex cannot connect to it. Update Memex and the server, then try again.",
    report: { code: "DISCOVERY_UNKNOWN_FORMAT" },
  },
  {
    site: "a server that uses another address",
    body: instanceDiscovery(LAB_ORIGIN, LAB_ID),
    error:
      "The Memex server at team.example uses another address: https://lab.example. Enter that address.",
    report: { code: "DISCOVERY_OTHER_ADDRESS" },
  },
  {
    site: "a server with a wrong setup",
    body: instanceDiscovery(TEAM_ORIGIN, TEAM_ID, {
      realtimeUrl: "wss://live.example/realtime",
    }),
    error:
      "The Memex server at team.example is not set up correctly. Ask the person who runs it for help.",
    report: { code: "DISCOVERY_OTHER_ENDPOINTS" },
  },
])("explains and reports $site", async ({ body, status, error, report }) => {
  answer(body, status);
  expect(await runtime.command({ action: "add", origin: TEAM_ORIGIN })).toEqual(
    { ok: false, error },
  );
  expect(runtime.captureError).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ message: error, ...report }),
    { context: "self-hosting:change-servers", errorClass: "yellow" },
  );
});

it("says that a server is no longer in the list", async () => {
  for (const action of ["switch", "remove", "begin-pairing"]) {
    expect(await runtime.command({ action, profileId: LAB_ID })).toEqual({
      ok: false,
      error: "The Memex server is no longer in the list.",
    });
  }
  expect(runtime.captureError).toHaveBeenCalledTimes(3);
});

it("reports a change that breaks the background one time", async () => {
  await runtime.command({ action: "add", origin: TEAM_ORIGIN });
  const error = new Error("The extension context is gone");
  const timer = vi.spyOn(globalThis, "setTimeout").mockImplementation(() => {
    throw error;
  });

  const answered = await runtime.command({
    action: "remove",
    profileId: TEAM_ID,
  });
  // The fake timers must be back before the end of the test restores them.
  timer.mockRestore();

  expect(answered).toEqual({ ok: false, error: error.message });
  expect(runtime.captureError).toHaveBeenCalledExactlyOnceWith(error, {
    context: "self-hosting:change-servers",
    errorClass: "yellow",
  });
});

it("does not report a failed check as a failed change", async () => {
  await runtime.command({ action: "check-compatibility", profileId: LAB_ID });
  expect(runtime.captureError).not.toHaveBeenCalled();
});

it.each([
  { moment: "before the answer", hasHeaders: false },
  { moment: "while the answer loads", hasHeaders: true },
])("stops the request to a server $moment", async ({ hasHeaders }) => {
  const reached = Promise.withResolvers<AbortSignal>();
  vi.stubGlobal(
    "fetch",
    async (_url: string, { signal }: { signal: AbortSignal }) => {
      if (hasHeaders) {
        // The body starts to load and never ends.
        return new Response(
          new ReadableStream({ pull: () => reached.resolve(signal) }),
        );
      }
      reached.resolve(signal);
      return new Promise<Response>(() => {});
    },
  );
  const stop = new AbortController();
  const check = runBoundaryEffect(discoverServer(TEAM_ORIGIN), {
    signal: stop.signal,
  });
  const request = await reached.promise;
  // The body read begins after the signal of the first attempt would end.
  await new Promise((resolve) => setImmediate(resolve));
  expect(request.aborted).toBe(false);

  stop.abort();

  await expect(check).rejects.toBeDefined();
  expect(request.aborted).toBe(true);
});
