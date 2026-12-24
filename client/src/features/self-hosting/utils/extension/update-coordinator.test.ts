/** The background asks for a compatible extension and installs it. */
import { Effect } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createBackendProfileRuntime,
  disposeBackendProfileRuntime,
} from "./test-backend-profile-runtime";
import { MEMEX_BLOCKED_UPDATE_STORAGE_KEY } from "./compatibility-signal";
import { setupExtensionUpdateCoordinator } from "./update-coordinator";

let browser: ReturnType<typeof createBackendProfileRuntime>["browser"];
const captureError = vi.fn();
const unreachable = new Error("Offline");

beforeEach(() => {
  captureError.mockReset();
  ({ browser } = createBackendProfileRuntime());
});

afterEach(disposeBackendProfileRuntime);

const start = async () => {
  setupExtensionUpdateCoordinator({
    checkCompatibility: () => Effect.fail(unreachable),
    extensionUpdate: browser.extensionUpdate,
    errorHandling: { captureError },
  });
  await vi.waitFor(() =>
    expect(browser.extensionUpdate.setTitle).toHaveBeenCalledWith(
      "Memex could not check server compatibility.",
    ),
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

it("installs a waited-for update and leaves another one to the browser", async () => {
  const install = await start();
  install();
  await new Promise(setImmediate);
  expect(browser.extensionUpdate.reload).not.toHaveBeenCalled();

  browser.store(MEMEX_BLOCKED_UPDATE_STORAGE_KEY, true);
  install();
  await vi.waitFor(() =>
    expect(browser.extensionUpdate.reload).toHaveBeenCalledOnce(),
  );
  expect(browser.stored(MEMEX_BLOCKED_UPDATE_STORAGE_KEY)).toBeUndefined();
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
