// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import type { StandbyTriggerHandoff } from "../../types";
import { SidebarTriggerLogic } from "./sidebar-trigger-logic";

const NO_KEYBOARD = { hasFocus: false, isSpaceDown: false };

async function setup(standbyTrigger?: StandbyTriggerHandoff) {
  vi.spyOn(window, "matchMedia").mockImplementation(
    () =>
      Object.assign(new EventTarget(), {
        matches: true,
      }) as unknown as MediaQueryList,
  );
  const logic = new SidebarTriggerLogic({
    initialInputs: {
      position: "bottom",
      isPageSaved: false,
      noteCount: 0,
      standbyTrigger,
    },
  });
  onTestFinished(async () => {
    await logic.cleanup();
    vi.restoreAllMocks();
  });
  await logic.initialize();
  return logic;
}

const movePointer = (clientX: number, clientY: number) =>
  window.dispatchEvent(new MouseEvent("mousemove", { clientX, clientY }));

it("shows the button while the pointer is in its corner", async () => {
  const logic = await setup();
  expect(logic.state.visible).toBe(false);
  movePointer(window.innerWidth - 10, window.innerHeight - 10);
  expect(logic.state.visible).toBe(true);
  movePointer(10, 10);
  expect(logic.state.visible).toBe(false);
});

it("takes the place of the button that the standby shows, until the pointer leaves", async () => {
  const release = vi.fn(() => NO_KEYBOARD);
  const logic = await setup({ isRevealed: () => true, release });
  expect(logic.state).toEqual({ visible: true, replacesStandby: true });
  logic.releaseStandby(document.createElement("div"));
  expect(release).toHaveBeenCalledOnce();
  movePointer(10, 10);
  expect(logic.state.visible).toBe(false);
});

/** This button replaced the one of the standby while the keyboard was on it. */
async function replaceFocusedButton({ isSpaceDown }: { isSpaceDown: boolean }) {
  const logic = await setup({
    isRevealed: () => false,
    release: () => ({ hasFocus: true, isSpaceDown }),
  });
  const trigger = document.createElement("div");
  const button = document.createElement("button");
  const onClick = vi.fn();
  button.addEventListener("click", onClick);
  trigger.append(button);
  document.body.append(trigger);
  onTestFinished(() => trigger.remove());
  logic.releaseStandby(trigger);
  expect(document.activeElement).toBe(button);
  const send = (type: "keydown" | "keyup", key = " ") =>
    button.dispatchEvent(new KeyboardEvent(type, { key }));
  return { button, onClick, send };
}

it("finishes a press of Space that began on the standby button, once", async () => {
  const { onClick, send } = await replaceFocusedButton({ isSpaceDown: true });
  send("keyup", "Shift");
  expect(onClick).not.toHaveBeenCalled();
  send("keyup");
  send("keyup");
  expect(onClick).toHaveBeenCalledOnce();
});

it.each([
  ["the keyboard left the button", (button: HTMLElement) => button.blur()],
  [
    "the browser counts the repeated key itself",
    (button: HTMLElement) =>
      button.dispatchEvent(new KeyboardEvent("keydown", { key: " " })),
  ],
])("does not click after %s", async (_case, act) => {
  const { button, onClick, send } = await replaceFocusedButton({
    isSpaceDown: true,
  });
  act(button);
  send("keyup");
  expect(onClick).not.toHaveBeenCalled();
});

it("keeps the keyboard on the button that it replaces, without a click", async () => {
  const { onClick, send } = await replaceFocusedButton({ isSpaceDown: false });
  send("keyup");
  expect(onClick).not.toHaveBeenCalled();
});

it("stays hidden when the standby shows no button", async () => {
  const logic = await setup({
    isRevealed: () => false,
    release: () => NO_KEYBOARD,
  });
  expect(logic.state).toEqual({ visible: false, replacesStandby: false });
});
