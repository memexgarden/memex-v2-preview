// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import { SidebarTriggerLogic } from "./sidebar-trigger-logic";

async function setup(standbyTrigger?: {
  isRevealed(): boolean;
  release(): void;
}) {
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
  const release = vi.fn();
  const logic = await setup({ isRevealed: () => true, release });
  expect(logic.state).toEqual({ visible: true, replacesStandby: true });
  logic.releaseStandby(document.createElement("div"));
  expect(release).toHaveBeenCalledOnce();
  movePointer(10, 10);
  expect(logic.state.visible).toBe(false);
});

it("stays hidden when the standby shows no button", async () => {
  const logic = await setup({ isRevealed: () => false, release: () => {} });
  expect(logic.state).toEqual({ visible: false, replacesStandby: false });
});
