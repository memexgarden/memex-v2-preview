// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import { KeyboardShortcutInputLogic } from "./keyboard-shortcut-input-logic";

async function setup() {
  const save = Promise.withResolvers<void>();
  const onSave = vi.fn((_shortcut: [string, string]) => save.promise);
  const logError = vi.fn();
  const logic = new KeyboardShortcutInputLogic({
    logger: { error: logError },
    initialInputs: { value: ["alt", "f"], onSave },
  } as never);
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  return { logic, save, onSave, logError };
}

function pressShortcut() {
  for (const type of ["keydown", "keyup"]) {
    for (const code of ["AltLeft", "KeyQ"]) {
      window.dispatchEvent(new KeyboardEvent(type, { code }));
    }
  }
}

it("saves a pressed shortcut and then stops the edit", async () => {
  const { logic, save, onSave, logError } = await setup();
  logic.startEditing();
  pressShortcut();
  expect(onSave.mock.calls).toEqual([[["alt", "q"]]]);
  expect(logic.state.isEditing).toBe(true);

  save.resolve();
  await vi.waitFor(() => expect(logic.state.isEditing).toBe(false));
  expect(logError).not.toHaveBeenCalled();
});

it("logs a failed save once and keeps the edit open", async () => {
  const { logic, save, logError } = await setup();
  logic.startEditing();
  pressShortcut();
  const error = new Error("offline");
  save.reject(error);

  await vi.waitFor(() =>
    expect(logError.mock.calls).toEqual([
      ["Failed to save shortcut", { error }],
    ]),
  );
  expect(logic.state.isEditing).toBe(true);
});

it("logs a save that fails after the input closes", async () => {
  const { logic, save, logError } = await setup();
  logic.startEditing();
  pressShortcut();
  await logic.cleanup();
  const error = new Error("offline");
  save.reject(error);

  await vi.waitFor(() =>
    expect(logError.mock.calls).toEqual([
      ["Failed to save shortcut", { error }],
    ]),
  );
});
