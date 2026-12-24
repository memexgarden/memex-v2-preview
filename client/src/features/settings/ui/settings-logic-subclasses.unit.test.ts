import { describe, expect, it, vi } from "vitest";
import { RetainReaderNotesProfileLogic } from "./retain-reader-notes-profile-logic";
import { ShareDisplayNameGateLogic } from "@/features/app-runtime/ui/share-display-name-gate/share-display-name-gate-logic";
import { createSettingsLogic, savedUser } from "./test-settings-logic";

describe("SettingsLogic subclasses", () => {
  it("edits, saves and closes the Retain Reader notes profile", async () => {
    const { deps, bgModules } = createSettingsLogic();
    const browserWindow = { location: { replace: vi.fn() } };
    const logic = new RetainReaderNotesProfileLogic({
      ...deps,
      browserWindow,
      initialInputs: {
        ...deps.initialInputs,
        user: savedUser({ name: "Ada", memexHandle: "adahandle" }),
        returnPath: "/reader/1",
      },
    } as never);
    await logic.initialize();
    expect(logic.state.editDisplayName).toBe("Ada");
    logic.setEditDisplayName("Ada Lovelace");
    expect(logic.hasUnsavedProfileEdits()).toBe(true);
    await logic.saveAndReturnToReader();
    expect(bgModules.userProfile.updateUserProfile).toHaveBeenCalledWith(
      expect.objectContaining({ displayName: "Ada Lovelace" }),
    );
    expect(browserWindow.location.replace).toHaveBeenCalledWith("/reader/1");
    await logic.cleanup();
  });

  it("edits, saves and closes the share display name gate", async () => {
    const { deps, bgModules } = createSettingsLogic();
    const onSaved = vi.fn(async () => undefined);
    const logic = new ShareDisplayNameGateLogic({
      ...deps,
      initialInputs: {
        ...deps.initialInputs,
        user: savedUser({ name: "", memexHandle: "gracehandle" }),
        isOpen: true,
        onCancel: vi.fn(),
        onSaved,
        displayNameRequiredError: "Name needed",
      },
    } as never);
    await logic.initialize();
    await logic.saveAndContinue();
    expect(logic.state.profileEditError).toBe("Name needed");
    expect(onSaved).not.toHaveBeenCalled();
    logic.setEditDisplayName("Grace");
    await logic.saveAndContinue();
    expect(bgModules.userProfile.updateUserProfile).toHaveBeenCalledWith(
      expect.objectContaining({ displayName: "Grace" }),
    );
    expect(onSaved).toHaveBeenCalled();
    await logic.cleanup();
  });

  it("does not share after the user leaves the name gate during the save", async () => {
    const { deps, bgModules } = createSettingsLogic();
    const onSaved = vi.fn(async () => undefined);
    const initialInputs = {
      ...deps.initialInputs,
      user: savedUser({ name: "", memexHandle: "gracehandle" }),
      isOpen: true,
      onCancel: vi.fn(),
      onSaved,
      displayNameRequiredError: "Name needed",
    };
    const logic = new ShareDisplayNameGateLogic({
      ...deps,
      initialInputs,
    } as never);
    await logic.initialize();
    logic.setEditDisplayName("Grace");
    const { updateUserProfile } = bgModules.userProfile;
    const answer = Promise.withResolvers<void>();
    const save = updateUserProfile.getMockImplementation()!;
    updateUserProfile.mockImplementation(async (...args) => {
      await answer.promise;
      return save(...args);
    });

    const saving = logic.saveAndContinue();
    await vi.waitFor(() => expect(updateUserProfile).toHaveBeenCalled());
    logic.receiveInputs({ ...initialInputs, isOpen: false } as never);
    answer.resolve();
    await saving;

    expect(onSaved).not.toHaveBeenCalled();
    await logic.cleanup();
  });
});
