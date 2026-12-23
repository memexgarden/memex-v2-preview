import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import type { InstanceBackupSettings } from "@app/common/features/self-hosting/utils/backup-settings";
import { BackupSetupLogic } from "./backup-setup-logic";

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
  const logic = new BackupSetupLogic({
    features: {
      saveBackupsEffect: () =>
        Effect.tryPromise({
          try: () => write.promise,
          catch: (error) => error,
        }),
    },
    errorHandling: { events: { emitDetached: captureError } },
    initialInputs: {
      publicOrigin: "https://memex.example",
      settings,
      onSaved,
    },
  } as never);
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  return { logic, write, captureError, onSaved, settings };
}

const report = (error: Error) => ({
  type: "captureError",
  error,
  options: { context: "self-hosting:backups-save", errorClass: "yellow" },
});

it("gives the saved settings to the page", async () => {
  const { logic, write, captureError, onSaved, settings } = await setup();
  const save = logic.save();
  write.resolve(settings as InstanceBackupSettings);
  await save;
  expect(onSaved).toHaveBeenCalledExactlyOnceWith(settings);
  expect(logic.state.saveState).toBe("success");
  expect(captureError).not.toHaveBeenCalled();
});

it("shows and reports a failed save", async () => {
  const { logic, write, captureError, onSaved } = await setup();
  const save = logic.save();
  const error = new Error("The folder is not writable");
  write.reject(error);
  await save;
  expect(logic.state.saveError).toBe("The folder is not writable");
  expect(captureError).toHaveBeenCalledExactlyOnceWith(report(error));
  expect(onSaved).not.toHaveBeenCalled();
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
