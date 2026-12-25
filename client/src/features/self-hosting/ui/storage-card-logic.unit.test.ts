import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import type { InstanceStorageSettings } from "@app/common/features/self-hosting/utils/storage-settings";
import { StorageCardLogic } from "./storage-card-logic";

const LOCAL: InstanceStorageSettings = {
  mode: "local",
  endpoint: "",
  bucket: "",
  region: "",
  editable: true,
  restartRequired: false,
};
const ORIGIN = "https://memex.example";

function setup() {
  const adminUpdate = {
    getStorage: vi.fn(() => Effect.succeed(LOCAL)),
    saveStorage: vi.fn(),
  };
  const captureError = vi.fn();
  const logic = new StorageCardLogic({
    adminUpdate,
    errorHandling: { events: { emitDetached: captureError } },
    initialInputs: {
      auth: { refreshIdToken: async () => ({ accessToken: "token-1" }) },
      publicOrigin: ORIGIN,
    },
  } as unknown as ConstructorParameters<typeof StorageCardLogic>[0]);
  return { logic, adminUpdate, captureError };
}

it("loads and saves the storage settings with the given Service", async () => {
  const { logic, adminUpdate, captureError } = setup();
  await logic.initialize();
  expect(logic.state.settings).toEqual(LOCAL);
  expect(adminUpdate.getStorage).toHaveBeenCalledExactlyOnceWith({
    publicOrigin: ORIGIN,
    accessToken: "token-1",
  });

  const saved: InstanceStorageSettings = {
    ...LOCAL,
    mode: "s3",
    bucket: "files",
    restartRequired: true,
  };
  adminUpdate.saveStorage.mockReturnValue(Effect.succeed(saved));
  logic.setMode("s3");
  logic.setField("bucket", "files");
  await logic.save();
  expect(adminUpdate.saveStorage).toHaveBeenCalledExactlyOnceWith({
    publicOrigin: ORIGIN,
    accessToken: "token-1",
    payload: {
      mode: "s3",
      endpoint: "",
      bucket: "files",
      region: "",
      accessKeyId: "",
      secretAccessKey: "",
    },
  });
  expect(logic.state.settings).toEqual(saved);
  expect(captureError).not.toHaveBeenCalled();
  await logic.cleanup();
});

it("reads the current storage settings after a restart", async () => {
  const { logic, adminUpdate } = setup();
  await logic.initialize();
  const before = logic.state;
  await logic.cleanup();

  const settings = { ...LOCAL, editable: false };
  adminUpdate.getStorage.mockReturnValueOnce(Effect.succeed(settings));
  await logic.initialize();

  expect(logic.state).toEqual({ ...before, settings });
  await logic.cleanup();
});

it("shows and reports a failed save, and keeps the last settings", async () => {
  const { logic, adminUpdate, captureError } = setup();
  await logic.initialize();
  const error = new Error("The bucket is not reachable");
  adminUpdate.saveStorage.mockReturnValue(Effect.fail(error));
  await logic.save();
  expect(logic.state.saveError).toBe("The bucket is not reachable");
  expect(logic.state.settings).toEqual(LOCAL);
  expect(captureError).toHaveBeenCalledExactlyOnceWith({
    type: "captureError",
    error,
    options: { context: "self-hosting:storage-save", errorClass: "yellow" },
  });
  await logic.cleanup();
});
