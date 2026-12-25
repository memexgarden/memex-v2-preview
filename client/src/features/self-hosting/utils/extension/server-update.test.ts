/** The extension follows a server update that an admin requested. */
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LAB_ID,
  LAB_ORIGIN,
  NOW,
  TEAM_ID,
  TEAM_ORIGIN,
  createBackendProfileRuntime,
  disposeBackendProfileRuntime,
  endExtensionLocks,
} from "./test-backend-profile-runtime";
import { EXTENSION_VERSION, instanceDiscovery } from "./test-extension-browser";

const POLL_MS = 5_000;
const CHECK_LIMIT_MS = 10_000;

let runtime: ReturnType<typeof createBackendProfileRuntime>;
let browser: (typeof runtime)["browser"];

beforeEach(async () => {
  runtime = createBackendProfileRuntime();
  browser = runtime.browser;
  runtime.startBackground();
  for (const [origin, id] of [
    [LAB_ORIGIN, LAB_ID],
    [TEAM_ORIGIN, TEAM_ID],
  ] as const) {
    runtime.addServer(origin, id);
    await runtime.command({ action: "add", origin });
  }
  runtime.adminUpdate.requestUpdate.mockReturnValue(
    Effect.succeed({
      state: { installedVersion: "2.1.0" },
      release: null,
    } as Effect.Success<ReturnType<typeof runtime.adminUpdate.requestUpdate>>),
  );
  runtime.adminUpdate.serverVersion.mockReturnValue(Effect.succeed("2.1.0"));
  runtime.http.getCompatibility.mockReturnValue(
    Effect.succeed({
      status: "compatible",
      blocked: false,
      componentToUpdate: null,
      message: "Compatible.",
      clientVersion: EXTENSION_VERSION,
      serverVersion: "2.2.0",
      protocolVersion: 1,
      minExtensionVersion: "1.0.0",
      maxExtensionVersion: null,
      recommendedExtensionVersion: "3.0.0",
      compatibilityRecordId: "record",
    }),
  );
});

afterEach(async () => {
  await endExtensionLocks();
  disposeBackendProfileRuntime();
});

const requestUpdate = () =>
  runtime.command({ action: "request-server-update" });

/** What the servers page shows about the update. */
const updateStatus = () => runtime.command({ action: "server-update-status" });
const listServers = () => runtime.command({ action: "list" });

describe("server update", () => {
  it("follows the request until the server runs the new version", async () => {
    expect(await requestUpdate()).toEqual({
      ok: true,
      update: {
        profileId: TEAM_ID,
        fromVersion: "2.1.0",
        requestedAt: NOW,
        previousFailedAt: null,
        status: "running",
        error: null,
      },
    });
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(await updateStatus()).toMatchObject({
      serverUpdate: { update: { status: "running" }, completed: null },
    });

    runtime.adminUpdate.serverVersion.mockReturnValue(Effect.succeed("2.2.0"));
    browser.instances.set(
      TEAM_ORIGIN,
      instanceDiscovery(TEAM_ORIGIN, TEAM_ID, { serverVersion: "2.2.0" }),
    );
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await vi.waitFor(async () =>
      expect(await updateStatus()).toMatchObject({
        serverUpdate: {
          update: null,
          completed: { profileId: TEAM_ID, version: "2.2.0" },
        },
      }),
    );
    expect(await updateStatus()).toMatchObject({
      serverUpdate: { update: null, completed: null },
    });
    expect(await listServers()).toMatchObject({
      store: {
        profiles: [
          {},
          { discovery: { serverVersion: "2.1.0" } },
          { discovery: { serverVersion: "2.2.0" } },
        ],
      },
    });
  });

  it("shows and reports an update that the server could not finish", async () => {
    await requestUpdate();
    runtime.adminUpdate.status.mockReturnValue(
      Effect.succeed({
        operations: {
          lastUpdate: {
            state: "failed",
            failedAt: "2026-12-01T00:00:03.000Z",
            error: "Disk full",
          },
        },
      }),
    );
    await vi.advanceTimersByTimeAsync(POLL_MS);

    expect(await updateStatus()).toMatchObject({
      serverUpdate: {
        update: {
          status: "failed",
          error: "The server update failed: Disk full",
        },
      },
    });
    expect(runtime.logError).toHaveBeenCalledExactlyOnceWith(
      "Memex server update failed",
      { error: new Error("The server update failed: Disk full") },
    );
  });

  it.each([
    ["status", () => runtime.adminUpdate.status.mockReturnValue(Effect.never)],
    [
      "compatibility",
      () => {
        runtime.adminUpdate.serverVersion.mockReturnValue(
          Effect.succeed("2.2.0"),
        );
        runtime.http.getCompatibility.mockReturnValue(Effect.never);
      },
    ],
  ])(
    "asks again when the restarting server never answers a %s check",
    async (_name, stopAnswering) => {
      await requestUpdate();
      stopAnswering();
      await vi.advanceTimersByTimeAsync(POLL_MS);
      const { serverVersion } = runtime.adminUpdate;
      expect(serverVersion).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(CHECK_LIMIT_MS + POLL_MS);
      expect(serverVersion).toHaveBeenCalledTimes(2);
    },
  );

  it("does not hold the store while the updated server answers", async () => {
    await requestUpdate();
    runtime.adminUpdate.serverVersion.mockReturnValue(Effect.succeed("2.2.0"));
    const release = browser.holdDiscovery(TEAM_ORIGIN);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await browser.discoveryStarted(TEAM_ORIGIN);

    expect(
      await Promise.race([
        runtime.command({ action: "remove", profileId: LAB_ID }),
        new Promise((resolve) => setImmediate(() => resolve("still waiting"))),
      ]),
    ).toEqual({ ok: true, reloadRequired: true });
    release();
    await vi.waitFor(async () =>
      expect(await updateStatus()).toMatchObject({
        serverUpdate: { completed: { version: "2.2.0" } },
      }),
    );
    expect(await listServers()).toMatchObject({
      store: { profiles: [{}, { id: TEAM_ID }] },
    });
  });
});
