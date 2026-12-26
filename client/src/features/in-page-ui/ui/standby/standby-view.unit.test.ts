import { expect, it, onTestFinished, vi } from "vitest";
import { StandbyView } from "./standby-view";
import { setupStandby } from "./test-in-page-standby";

type SetupOptions = NonNullable<Parameters<typeof setupStandby>[0]>;

/** Counted from the bottom right corner of the window, where the button is. */
const placeInCorner = (fromRight: number, fromBottom: number) => ({
  clientX: window.innerWidth - fromRight,
  clientY: window.innerHeight - fromBottom,
});

const movePointer = (fromRight: number, fromBottom: number) =>
  document.body.dispatchEvent(
    new MouseEvent("mousemove", {
      ...placeInCorner(fromRight, fromBottom),
      bubbles: true,
    }),
  );

/** A standby with its real corner button on a page that is not saved. */
async function setupButton(prepare?: SetupOptions["prepare"]) {
  let view!: StandbyView;
  const standby = await setupStandby({
    prepare,
    shownTrigger: () =>
      (view = new StandbyView(window, "chrome-extension://memex/logo.svg")),
  });
  onTestFinished(() => view.remove());
  view.connect(standby.logic);
  await vi.waitFor(() => {
    expect(standby.logic.state.isPageUnsaved).toBe(true);
    expect(standby.logic.state.settings).not.toBeNull();
  });
  const button = document
    .querySelector("#memex-in-page-standby-host")
    ?.shadowRoot?.querySelector("button");
  if (!button) throw new Error("The standby shows no corner button");
  return { ...standby, button, view };
}

/**
 * The pointer came to the corner button during its slide. The button then
 * moved on, away from the pointer.
 */
async function setupHoveredButton() {
  const standby = await setupButton();
  const { button } = standby;
  button.dispatchEvent(new MouseEvent("mouseenter", placeInCorner(24, 25)));
  button.getBoundingClientRect = () =>
    new DOMRect(window.innerWidth - 57, window.innerHeight - 41, 32, 32);
  button.dispatchEvent(new MouseEvent("mouseleave", placeInCorner(24, 25)));
  expect(standby.starts).toHaveLength(1);
  return standby;
}

it("loads the UI as soon as the pointer brings the button up", async () => {
  const { starts, view } = await setupButton();
  movePointer(window.innerWidth / 2, 60);
  movePointer(60, window.innerHeight / 2);
  expect(view.isRevealed()).toBe(false);
  expect(starts).toHaveLength(0);
  movePointer(140, 100);
  expect(view.isRevealed()).toBe(true);
  expect(starts).toHaveLength(1);
});

it("loads the UI when the keyboard brings the button up", async () => {
  const { button, starts, view } = await setupButton();
  button.focus();
  expect(starts).toHaveLength(1);
  const press = (type: string) =>
    button.dispatchEvent(new KeyboardEvent(type, { key: " " }));
  press("keydown");
  press("keyup");
  press("keydown");
  // The button of the UI takes the keyboard over, with the key that is down.
  expect(view.release()).toEqual({ hasFocus: true, isSpaceDown: true });
});

it("loads the UI of a button that always shows at the first touch, not before", async () => {
  const { button, received, showUi, starts, view } = await setupButton(() => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (media) =>
        Object.assign(new EventTarget(), {
          matches: false,
          media,
        }) as unknown as MediaQueryList,
    );
  });
  expect(view.isRevealed()).toBe(true);
  movePointer(140, 100);
  expect(starts).toHaveLength(0);
  button.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(starts).toHaveLength(1);
  button.click();
  showUi();
  expect(received).toEqual([{ type: "sidebarOpen", mode: "ribbon" }]);
});

it("opens the actions for a resting pointer that the button slid away from", async () => {
  const { view, showUi, received } = await setupHoveredButton();
  view.release();
  showUi();
  expect(received).toEqual([{ type: "sidebarOpen", mode: "ribbon" }]);
});

it.each([
  ["to the page, before the UI replaced the button", 400, 25, true],
  ["to the page, after the UI replaced the button", 400, 25, false],
  // The actions would open below the pointer, and stay open.
  ["above the actions", 24, 70, false],
])(
  "does not open the actions when the pointer left %s",
  async (_place, fromRight, fromBottom, leavesFirst) => {
    const { view, showUi, received } = await setupHoveredButton();
    if (leavesFirst) movePointer(fromRight, fromBottom);
    view.release();
    if (!leavesFirst) movePointer(fromRight, fromBottom);
    showUi();
    expect(received).toEqual([]);
  },
);

it("does not open the actions when the pointer left the window", async () => {
  const { view, showUi, received } = await setupHoveredButton();
  view.release();
  document.documentElement.dispatchEvent(new MouseEvent("mouseleave"));
  showUi();
  expect(received).toEqual([]);
});

it.each([
  ["next to the button", "block", "56px"],
  // As the styles do in a narrow window. The test page has no styles.
  ["at the edge when the styles hide the button", "none", "8px"],
])("shows a failed load %s", async (_place, display, right) => {
  const { button, starts } = await setupButton();
  const root = button.getRootNode() as ShadowRoot;
  root.querySelector<HTMLElement>(".trigger")!.style.display = display;
  button.click();
  starts[0]?.fail(new Error("The script did not load"));
  const notice = await vi.waitFor(() => {
    const shown = root.querySelector<HTMLElement>(".notice:not([hidden])");
    expect(shown?.textContent).toContain("Memex could not load.");
    return shown!;
  });
  expect(notice.style.right).toBe(right);
});
