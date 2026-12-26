/** The background asks for a compatible extension and installs it. */
import { Effect } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  HOSTED_ID,
  LAB_ID,
  LAB_ORIGIN,
  NOW,
  TEAM_ID,
  TEAM_ORIGIN,
  createBackendProfileRuntime,
  disposeBackendProfileRuntime,
} from "./test-backend-profile-runtime";
import { EXTENSION_VERSION } from "./test-extension-browser";
import {
  handleCompatibilityError,
  setupExtensionUpdateCoordinator,
} from "./update-coordinator";

let runtime: ReturnType<typeof createBackendProfileRuntime>;
let browser: (typeof runtime)["browser"];
const captureError = vi.fn();
const unreachable = new Error("Offline");

beforeEach(() => {
  captureError.mockReset();
  runtime = createBackendProfileRuntime();
  ({ browser } = runtime);
});

afterEach(disposeBackendProfileRuntime);

type CheckCompatibility = Parameters<
  typeof setupExtensionUpdateCoordinator
>[0]["checkCompatibility"];

const start = async (
  title = "Memex could not check server compatibility.",
  checkCompatibility: CheckCompatibility = () => Effect.fail(unreachable),
) => {
  setupExtensionUpdateCoordinator({
    checkCompatibility,
    extensionUpdate: browser.extensionUpdate,
    errorHandling: { captureError },
  });
  await vi.waitFor(() =>
    expect(browser.extensionUpdate.setTitle).toHaveBeenCalledWith(title),
  );
  const [[install]] = browser.extensionUpdate.onUpdateAvailable.mock.calls;
  return install;
};

it("reports a failed check one time", async () => {
  await start();
  expect(captureError).toHaveBeenCalledExactlyOnceWith(unreachable, {
    context: "self-hosting:compatibility-check",
    errorClass: "yellow",
  });
});

it("reports a check that it could not schedule", async () => {
  const failure = new Error("Alarms are not available");
  browser.extensionUpdate.createAlarm = () => Promise.reject(failure);
  await start();
  await vi.waitFor(() =>
    expect(captureError).toHaveBeenCalledWith(failure, {
      context: "self-hosting:compatibility-check",
      errorClass: "yellow",
    }),
  );
});

it("leaves an update that no server waits for to the browser", async () => {
  const install = await start();
  install();
  await new Promise(setImmediate);
  expect(browser.extensionUpdate.reload).not.toHaveBeenCalled();
});

it("installs the update that the server requires one time", async () => {
  browser.extensionUpdate.canRequestUpdate = () => true;
  const install = await start(
    "Memex extension update required: Update the extension.",
    () =>
      Effect.succeed({
        profileId: HOSTED_ID,
        status: "extension_update_required",
        blocked: true,
        componentToUpdate: "extension",
        message: "Update the extension.",
        serverVersion: "2.1.0",
        extensionVersion: EXTENSION_VERSION,
        checkedAt: NOW,
      }),
  );
  await vi.waitFor(() =>
    expect(browser.extensionUpdate.requestUpdate).toHaveBeenCalledOnce(),
  );
  install();
  await vi.waitFor(() =>
    expect(browser.extensionUpdate.reload).toHaveBeenCalledOnce(),
  );
  install();
  await new Promise(setImmediate);
  expect(browser.extensionUpdate.reload).toHaveBeenCalledOnce();
});

it("reports an update that it could not look up", async () => {
  const install = await start();
  const failure = new Error("Storage failed");
  vi.spyOn(chrome.storage.local, "get").mockRejectedValueOnce(failure);
  install();
  await vi.waitFor(() =>
    expect(captureError).toHaveBeenCalledWith(failure, expect.anything()),
  );
});

it("stores a refusal for the server that sent it after the user changed servers", async () => {
  runtime.startBackground();
  runtime.addServer(TEAM_ORIGIN, TEAM_ID);
  await runtime.command({ action: "add", origin: TEAM_ORIGIN });
  // The background still runs on the first server until it reloads.
  runtime.addServer(LAB_ORIGIN, LAB_ID);
  await runtime.command({ action: "add", origin: LAB_ORIGIN });

  await handleCompatibilityError({
    envelope: {
      error: "memex_incompatible_client",
      errorCode: "extension_update_required",
      message: "Update the extension.",
      blocked: true,
      componentToUpdate: "extension",
      clientVersion: EXTENSION_VERSION,
      serverVersion: "2.1.0",
      protocolVersion: 1,
      minExtensionVersion: "4.0.0",
      maxExtensionVersion: null,
      recommendedExtensionVersion: "4.0.0",
      compatibilityRecordId: "record",
    },
    profileId: TEAM_ID,
    backendProfiles: runtime.backendProfiles,
    extensionUpdate: browser.extensionUpdate,
  });

  expect(await runtime.command({ action: "list" })).toMatchObject({
    store: { activeProfileId: LAB_ID },
    compatibility: { [TEAM_ID]: { blocked: true } },
  });
  expect(
    Object.keys(
      browser.stored("memex-self-hosting:compatibility:v1") as object,
    ),
  ).toEqual([TEAM_ID]);
  expect(browser.extensionUpdate.setBadgeText).not.toHaveBeenCalled();
});
