// @vitest-environment happy-dom
// @vitest-environment-options {"url": "https://en.wikipedia.org/wiki/Hypertext"}
import { expect, it, vi } from "vitest";
import type { RegisteredModule } from "@/features/web-extension-rpc/types";
import type { PageStandbyStatus } from "../../types";
import {
  ALT,
  pressKeys,
  S,
  selectText,
  setupStandby,
  STANDBY_PLAN,
  UNSAVED,
  USER_ID,
} from "./test-in-page-standby";

const SAVED: PageStandbyStatus["status"] = {
  page: { id: "page-1" } as never,
  unsaved: false,
  noteCount: 2,
};

const isUnsavedShown = (logic: { state: { isPageUnsaved: boolean } }) =>
  vi.waitFor(() => expect(logic.state.isPageUnsaved).toBe(true));

it("loads nothing on a page that is not saved until somebody uses Memex", async () => {
  const { logic, starts } = await setupStandby();
  await isUnsavedShown(logic);
  expect(logic.state.settings).toEqual(
    STANDBY_PLAN.kind === "standby" && STANDBY_PLAN.settings,
  );
  window.dispatchEvent(new Event("focus"));
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(starts).toHaveLength(0);
});

it("loads the UI at once on a saved page and hands over the status that it read", async () => {
  const { background, starts, logic } = await setupStandby({
    readStatus: async () => SAVED,
  });
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  expect(logic.state).toMatchObject({
    isPageUnsaved: false,
    isPersonWaiting: false,
  });
  const { takePageStatus } = starts[0].handoff;
  const page = { userId: USER_ID, externalId: window.location.href };
  expect(await takePageStatus(page)).toEqual(SAVED);
  // The UI reads the status itself from then on.
  expect(await takePageStatus(page)).toBeUndefined();
  expect(background.inPageStandby.readPageStatus).toHaveBeenCalledTimes(1);
});

it("does not hand over the status of another account", async () => {
  const { starts } = await setupStandby({ readStatus: async () => SAVED });
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  expect(
    await starts[0].handoff.takePageStatus({
      userId: "user-2",
      externalId: window.location.href,
    }),
  ).toBeUndefined();
});

it.each([
  [
    "the plan says so",
    { readPagePlan: async () => ({ kind: "load-ui" as const }) },
  ],
  [
    "the plan cannot be read",
    { readPagePlan: () => Promise.reject(new Error("offline")) },
  ],
  [
    "the status cannot be read",
    { readStatus: () => Promise.reject(new Error("offline")) },
  ],
])("loads the UI when %s", async (_reason, options) => {
  const { starts } = await setupStandby(options);
  await vi.waitFor(() => expect(starts).toHaveLength(1));
});

it("saves with the first shortcut, once", async () => {
  const { logic, received, showUi, starts } = await setupStandby();
  await isUnsavedShown(logic);
  pressKeys(ALT, S);
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  expect(logic.state.isPersonWaiting).toBe(true);
  showUi();
  expect(
    received.filter((event) => event.type === "shortcutTriggered"),
  ).toMatchObject([{ shortcutId: "savePage" }]);
  pressKeys(ALT, S);
  expect(
    received.filter((event) => event.type === "shortcutTriggered"),
  ).toHaveLength(1);
});

it("does not run a shortcut on the page that opened after it", async () => {
  const { logic, received, showUi, starts } = await setupStandby();
  await isUnsavedShown(logic);
  pressKeys(ALT, S);
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  window.history.pushState(null, "", "/wiki/Memex");
  showUi();
  expect(
    received.filter((event) => event.type === "shortcutTriggered"),
  ).toEqual([]);
});

it("shows the tooltip of the first selection once, also when it grew", async () => {
  const { logic, received, showUi, starts } = await setupStandby();
  await isUnsavedShown(logic);
  selectText("Hypertext is text displayed on a computer display");
  document.dispatchEvent(new Event("selectionchange"));
  document.dispatchEvent(new Event("mouseup"));
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  expect(logic.state.noticePlace).toBeInstanceOf(DOMRect);
  showUi();
  expect(received).toEqual([{ type: "standbyInputReplayed", key: null }]);
});

it("ignores a selection when the tooltip is off", async () => {
  if (STANDBY_PLAN.kind !== "standby") throw new Error("No standby plan");
  const settings = { ...STANDBY_PLAN.settings, opensOnSelection: false };
  const { logic, starts } = await setupStandby({
    readPagePlan: async () => ({ kind: "standby", settings }),
  });
  await isUnsavedShown(logic);
  selectText("Hypertext");
  document.dispatchEvent(new Event("mouseup"));
  expect(starts).toHaveLength(0);
});

it("opens the ribbon for a click, but not when the pointer only passed", async () => {
  const { logic, received, showUi, trigger } = await setupStandby();
  await isUnsavedShown(logic);
  logic.openActions({ byPointer: true });
  trigger.isPointerThere.mockReturnValue(false);
  logic.openActions();
  showUi();
  expect(received).toEqual([{ type: "sidebarOpen", mode: "ribbon" }]);
});

it("answers a call of the background with the UI that the call loads", async () => {
  const { logic, starts, transport, showUi } = await setupStandby();
  await isUnsavedShown(logic);
  const answer = transport.callOwnModule("ui", "openSidebar", ["notes"]);
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  const openSidebar = vi.fn(async () => "opened");
  starts[0].handoff.rpcTransport.register("ui", {
    openSidebar,
  } as unknown as RegisteredModule);
  expect(openSidebar).not.toHaveBeenCalled();
  showUi();
  expect(await answer).toBe("opened");
  expect(openSidebar).toHaveBeenCalledExactlyOnceWith("notes");
});

it("keeps the first action through a failed load, and runs it after the retry", async () => {
  const { logic, received, showUi, starts } = await setupStandby();
  await isUnsavedShown(logic);
  logic.openActions();
  starts[0].fail(new Error("Failed to fetch dynamically imported module"));
  await vi.waitFor(() => expect(logic.state.loadUiState).toBe("error"));
  expect(received).toEqual([]);
  logic.retry();
  expect(starts).toHaveLength(2);
  showUi();
  expect(received).toEqual([{ type: "sidebarOpen", mode: "ribbon" }]);
});

it("drops the first action when the person closes the error, and works again", async () => {
  const { logic, received, showUi, starts } = await setupStandby();
  await isUnsavedShown(logic);
  logic.openActions();
  starts[0].fail(new Error("Failed to fetch dynamically imported module"));
  await vi.waitFor(() => expect(logic.state.loadUiState).toBe("error"));
  logic.closeNotice();
  expect(logic.state).toMatchObject({
    loadUiState: "pristine",
    isPersonWaiting: false,
  });
  pressKeys(ALT, S);
  await vi.waitFor(() => expect(starts).toHaveLength(2));
  showUi();
  expect(
    received.filter((event) => event.type !== "standbyInputReplayed"),
  ).toMatchObject([{ type: "shortcutTriggered", shortcutId: "savePage" }]);
});

it("asks for a reload when an update replaced the extension", async () => {
  const { disconnectExtension, logic, starts } = await setupStandby();
  await isUnsavedShown(logic);
  disconnectExtension();
  logic.openActions();
  expect(logic.state.isOutdated).toBe(true);
  expect(starts).toHaveLength(0);
});

it("checks each page of a single-page site", async () => {
  let status: PageStandbyStatus["status"] = UNSAVED;
  const { logic, starts, transport } = await setupStandby({
    readStatus: async () => status,
  });
  await isUnsavedShown(logic);
  status = SAVED;
  window.history.pushState(null, "", "/wiki/Memex");
  await transport.callOwnModule("navigation", "handleUrlChanged", []);
  expect(logic.state.isPageUnsaved).toBe(false);
  await vi.waitFor(() => expect(starts).toHaveLength(1));
});

it("loads the UI when the page is saved from somewhere else", async () => {
  const { logic, pageEvents, starts } = await setupStandby();
  await isUnsavedShown(logic);
  const entityCreated = (external_id: string) =>
    pageEvents.emit({ type: "entityCreated", entity: { external_id } });
  await entityCreated("https://en.wikipedia.org/wiki/Memex");
  expect(starts).toHaveLength(0);
  await entityCreated(window.location.href);
  expect(starts).toHaveLength(1);
});

it("stops shortcuts and the selection after a logout, and starts them after a sign-in", async () => {
  const { authEvents, background, logic, starts } = await setupStandby();
  await isUnsavedShown(logic);
  background.inPageStandby.readPagePlan.mockResolvedValue({
    kind: "signed-out",
  });
  await authEvents.emit({ type: "authStateChanged", user: null });
  await vi.waitFor(() => expect(logic.state.settings).toBeNull());
  pressKeys(ALT, S);
  selectText("Hypertext");
  document.dispatchEvent(new Event("mouseup"));
  expect(starts).toHaveLength(0);

  background.inPageStandby.readPagePlan.mockResolvedValue(STANDBY_PLAN);
  await authEvents.emit({ type: "authStateChanged", user: { id: USER_ID } });
  await vi.waitFor(() => expect(logic.state.settings).not.toBeNull());
  pressKeys(ALT, S);
  await vi.waitFor(() => expect(starts).toHaveLength(1));
});

it("leaves the page when the background wants to start it again", async () => {
  const { logic, remove, transport } = await setupStandby();
  await isUnsavedShown(logic);
  await transport.callOwnModule("lifecycle", "unload", [{ canReinject: true }]);
  expect(remove).toHaveBeenCalledOnce();
});
