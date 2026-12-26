import { expect, it, onTestFinished, vi } from "vitest";
import { StandbyView } from "./standby-view";
import { selectText, setupStandby } from "./test-in-page-standby";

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

/** The notice with this text, as soon as it shows. */
const waitForNotice = (button: HTMLElement, text: string) =>
  vi.waitFor(() => {
    const notice = (button.getRootNode() as ShadowRoot).querySelector(
      ".notice:not([hidden])",
    );
    expect(notice?.textContent).toContain(text);
    return notice as HTMLElement;
  });

/** As the styles do in a narrow window. The test page has no styles. */
const showTrigger = (button: HTMLElement, isShown: boolean) => {
  button.closest<HTMLElement>(".trigger")!.style.display = isShown
    ? "block"
    : "none";
};

it.each([
  ["next to the button", true, "56px"],
  ["at the edge when the styles hide the button", false, "8px"],
])("shows a failed load %s", async (_place, isShown, right) => {
  const { button, starts } = await setupButton();
  showTrigger(button, isShown);
  button.click();
  starts[0]?.fail(new Error("The script did not load"));
  const notice = await waitForNotice(button, "Memex could not load.");
  expect(notice.style.right).toBe(right);
  // The window gets narrower or wider, across the width of the styles.
  showTrigger(button, !isShown);
  window.dispatchEvent(new Event("resize"));
  expect(notice.style.right).toBe(isShown ? "8px" : "56px");
});

it.each(["Memex could not load.", "Memex was updated."])(
  "keeps '%s' closed when the pointer moves on in the corner, until the next use",
  async (text) => {
    const { button, disconnectExtension, starts } = await setupButton();
    if (text === "Memex was updated.") disconnectExtension();
    movePointer(140, 100);
    starts[0]?.fail(new Error("The script did not load"));
    const notice = await waitForNotice(button, text);
    const startsBeforeClose = starts.length;
    notice.querySelector<HTMLElement>("button.close")?.click();
    expect(notice.hidden).toBe(true);
    movePointer(130, 100);
    expect(notice.hidden).toBe(true);
    expect(starts).toHaveLength(startsBeforeClose);

    button.click();
    starts[startsBeforeClose]?.fail(new Error("The script did not load"));
    await waitForNotice(button, text);
  },
);

it("keeps the notice of a selection at the right edge off the scrollbar", async () => {
  const { button, starts } = await setupButton();
  const pageWidth = window.innerWidth - 15;
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(
    pageWidth,
  );
  Range.prototype.getBoundingClientRect = () =>
    new DOMRect(pageWidth - 60, 20, 30, 10);
  selectText("Hypertext");
  document.dispatchEvent(new Event("selectionchange"));
  const notice = button
    .closest(".trigger")!
    .parentNode!.querySelector<HTMLElement>(".notice")!;
  // A box takes no more than the room on its right.
  notice.getBoundingClientRect = () => {
    const left = Number.parseFloat(notice.style.left) || 0;
    return new DOMRect(left, 0, Math.min(330, pageWidth - left), 60);
  };
  for (const start of [0, 1]) {
    if (start === 1) {
      // A narrow message before this one was further to the right.
      notice.style.left = `${pageWidth - 100}px`;
      selectText("Hypertext is text");
      document.dispatchEvent(new Event("selectionchange"));
    }
    starts[start]?.fail(new Error("The script did not load"));
    await waitForNotice(button, "Memex could not load.");
    expect(notice.style.left).toBe(`${pageWidth - 330 - 8}px`);
  }
});
