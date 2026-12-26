import { describe, expect, it, vi } from "vitest";
import { ShareDisplayNameGateLogic } from "@/features/app-runtime/ui/share-display-name-gate/share-display-name-gate-logic";
import { createSettingsLogic, savedUser } from "./test-settings-logic";

describe("SettingsLogic subclasses", () => {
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
