import { expect, it, onTestFinished, vi } from "vitest";
import type { InstanceBackupSettings } from "@app/common/features/self-hosting/utils/backup-settings";
import { attempt } from "../utils/attempt";
import { BackupSetupLogic } from "./backup-setup-logic";
import { FeatureSettingsGlobalPlugin } from "./feature-settings-global-plugin";

const ORIGIN = "https://memex.example";

async function setup() {
  const write = Promise.withResolvers<InstanceBackupSettings>();
  const captureError = vi.fn();
  const onSaved = vi.fn();
  const settings = {
    mode: "folder",
    folder: "/backups",
    endpoint: "",
    bucket: "",
    region: "",
  };
  const errorHandling = { events: { emitDetached: captureError } };
  const saveBackups = vi.fn((_input: unknown) => attempt(() => write.promise));
  const plugin = new FeatureSettingsGlobalPlugin({
    services: {
      adminUpdate: { saveBackups },
      auth: { getCurrentSession: async () => ({ accessToken: "token-1" }) },
    },
    api: { background: { errorHandling } },
  } as never);
  await plugin.initialize();
  onTestFinished(() => plugin.cleanup());
  const logic = new BackupSetupLogic({
    features: plugin.reader,
    errorHandling,
    initialInputs: {
      publicOrigin: ORIGIN,
      settings,
      onSaved,
    },
  } as never);
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  const cachedSettings = () => plugin.state.backupsByOrigin[ORIGIN]?.settings;
  return {
    logic,
    write,
    captureError,
    onSaved,
    settings,
    saveBackups,
    cachedSettings,
  };
}

const report = (error: Error) => ({
  type: "captureError",
  error,
  options: { context: "self-hosting:backups-save", errorClass: "yellow" },
});

it("gives the saved settings to the page", async () => {
  const {
    logic,
    write,
    captureError,
    onSaved,
    settings,
    saveBackups,
    cachedSettings,
  } = await setup();
  const save = logic.save();
  write.resolve(settings as InstanceBackupSettings);
  await save;
  expect(saveBackups).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      accessToken: "token-1",
      publicOrigin: ORIGIN,
      payload: { mode: "folder", folder: "/backups" },
    }),
  );
  expect(cachedSettings()).toEqual(settings);
  expect(onSaved).toHaveBeenCalledExactlyOnceWith(settings);
  expect(logic.state.saveState).toBe("success");
  expect(captureError).not.toHaveBeenCalled();
});

it("shows and reports a failed save", async () => {
  const { logic, write, captureError, onSaved, cachedSettings } = await setup();
  const save = logic.save();
  const error = new Error("The folder is not writable");
  write.reject(error);
  await save;
  expect(logic.state.saveError).toBe("The folder is not writable");
  expect(captureError).toHaveBeenCalledExactlyOnceWith(report(error));
  expect(onSaved).not.toHaveBeenCalled();
  expect(cachedSettings()).toBeUndefined();
});

it("reports a save that fails after the form closes", async () => {
  const { logic, write, captureError } = await setup();
  const save = logic.save();
  await logic.cleanup();
  const error = new Error("The folder is not writable");
  write.reject(error);
  await save;
  expect(captureError).toHaveBeenCalledExactlyOnceWith(report(error));
});
