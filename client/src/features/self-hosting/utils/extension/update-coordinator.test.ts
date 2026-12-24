/** The background asks for a compatible extension and installs it. */
import { Effect } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  HOSTED_ID,
  NOW,
  createBackendProfileRuntime,
  disposeBackendProfileRuntime,
} from "./test-backend-profile-runtime";
import { EXTENSION_VERSION } from "./test-extension-browser";
import { setupExtensionUpdateCoordinator } from "./update-coordinator";

let browser: ReturnType<typeof createBackendProfileRuntime>["browser"];
const captureError = vi.fn();
const unreachable = new Error("Offline");

beforeEach(() => {
  captureError.mockReset();
  ({ browser } = createBackendProfileRuntime());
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
