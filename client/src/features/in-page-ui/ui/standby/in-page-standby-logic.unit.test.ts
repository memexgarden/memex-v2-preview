import { expect, it, vi } from "vitest";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { buildSavedPage } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { RegisteredModule } from "@/features/web-extension-rpc/types";
import { AUTO_MODE_STORAGE_KEY } from "../../storage/auto-mode-storage";
import {
  ALT,
  PAGE_URL,
  pressKeys,
  S,
  selectText,
  setupStandby,
} from "./test-in-page-standby";

type SetupOptions = NonNullable<Parameters<typeof setupStandby>[0]>;

const isUnsavedShown = (logic: { state: { isPageUnsaved: boolean } }) =>
  vi.waitFor(() => expect(logic.state.isPageUnsaved).toBe(true));

it("loads nothing on a page that is not saved until somebody uses Memex", async () => {
  const { logic, starts, userId } = await setupStandby();
  await isUnsavedShown(logic);
  await vi.waitFor(() =>
    expect(logic.state.settings).toMatchObject({
      userId,
      trigger: { position: "bottom", size: "medium" },
      opensOnSelection: true,
    }),
  );
  window.dispatchEvent(new Event("focus"));
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(starts).toHaveLength(0);
});

it("loads the UI at once on a saved page and hands over the status that it read", async () => {
  const { countStatusReads, logic, starts, userId } = await setupStandby({
    prepare: (app) => app.savePage(PAGE_URL),
  });
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  expect(logic.state).toMatchObject({
    isPageUnsaved: false,
    isPersonWaiting: false,
  });
  const { takePageStatus } = starts[0].handoff;
  const page = { userId, externalId: getContentIdForUrl(PAGE_URL) };
  expect(await takePageStatus(page)).toMatchObject({
    page: { external_id: page.externalId },
    unsaved: false,
    noteCount: 1,
  });
  // The UI reads the status itself from then on.
  expect(await takePageStatus(page)).toBeUndefined();
  expect(countStatusReads()).toBe(1);
});

it("does not hand over the status of another account", async () => {
  const { secondUser, starts } = await setupStandby({
    prepare: (app) => app.savePage(PAGE_URL),
  });
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  expect(
    await starts[0].handoff.takePageStatus({
      userId: secondUser.id,
      externalId: getContentIdForUrl(PAGE_URL),
    }),
  ).toBeUndefined();
});

it.each<[string, SetupOptions["prepare"]]>([
  [
    "the plan says so",
    ({ services }) =>
      services.localStorage.setItem(AUTO_MODE_STORAGE_KEY, "true"),
  ],
  [
    "the plan cannot be read",
    ({ services }) => {
      services.localStorage.getItem = () =>
        Promise.reject(new Error("The browser storage does not answer"));
    },
  ],
  [
    "the status cannot be read",
    ({ failRequests }) => failRequests("get_personal_page_status"),
  ],
])("loads the UI when %s", async (_reason, prepare) => {
  const { starts } = await setupStandby({ prepare });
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
  const { logic, starts } = await setupStandby({
    prepare: ({ changeInPageUi }) =>
      changeInPageUi("highlightTooltip", { config: { enabled: false } }),
  });
  await isUnsavedShown(logic);
  await vi.waitFor(() =>
    expect(logic.state.settings?.opensOnSelection).toBe(false),
  );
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

it("ignores a late UI handoff from before the standby restarted", async () => {
  const { logic, starts, showUi, received } = await setupStandby();
  await isUnsavedShown(logic);
  logic.prepareUi();
  await logic.cleanup();
  await logic.initialize();
  logic.openActions();
  expect(starts).toHaveLength(2);

  showUi(starts[0]);
  expect(logic.state.isUiReady).toBe(false);
  expect(received).toEqual([]);

  showUi(starts[1]);
  expect(logic.state.isUiReady).toBe(true);
  expect(received).toEqual([{ type: "sidebarOpen", mode: "ribbon" }]);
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

it("opens the actions after the retry of a hover, which the pointer left for the notice", async () => {
  const { logic, received, showUi, starts, trigger } = await setupStandby();
  await isUnsavedShown(logic);
  trigger.isPointerThere.mockReturnValue(false);
  const hoverAndFail = async () => {
    logic.openActions({ byPointer: true });
    starts.at(-1)?.fail(new Error("Failed to fetch the module"));
    await vi.waitFor(() => expect(logic.state.loadUiState).toBe("error"));
  };
  await hoverAndFail();
  logic.closeNotice();
  await hoverAndFail();
  logic.retry();
  // Not in the button, which hides without the pointer.
  expect(logic.state.noticePlace).toBe("corner");
  showUi();
  expect(received).toEqual([{ type: "sidebarOpen", mode: "ribbon" }]);
});

it("does not open the actions for a pointer that only passes the button after the retry", async () => {
  const { logic, received, showUi, starts, trigger } = await setupStandby();
  await isUnsavedShown(logic);
  logic.prepareUi();
  starts[0].fail(new Error("Failed to fetch the module"));
  await vi.waitFor(() => expect(logic.state.loadUiState).toBe("error"));
  logic.retry();
  trigger.isPointerThere.mockReturnValue(false);
  logic.openActions({ byPointer: true });
  showUi();
  expect(received).toEqual([]);
});

it.each(["mouseup", "keyup"])(
  "loads nothing for the %s that closes the error while the text is still selected",
  async (type) => {
    const { logic, starts } = await setupStandby();
    await isUnsavedShown(logic);
    selectText("Hypertext");
    document.dispatchEvent(new Event("selectionchange"));
    starts[0].fail(new Error("Failed to fetch the module"));
    await vi.waitFor(() => expect(logic.state.loadUiState).toBe("error"));
    // A mouse comes up before the click, and a key after it.
    if (type === "mouseup") document.dispatchEvent(new Event(type));
    logic.closeNotice();
    if (type === "keyup") document.dispatchEvent(new Event(type));
    expect(starts).toHaveLength(1);

    selectText("Hypertext is text");
    document.dispatchEvent(new Event("selectionchange"));
    expect(starts).toHaveLength(2);
  },
);

it("starts no second load after a close while one runs, which would remove the standby", async () => {
  const { logic, received, remove, showUi, starts } = await setupStandby();
  // The standby does not know the settings yet, so this does not count.
  expect(logic.state.settings).toBeNull();
  selectText("Hypertext");
  await isUnsavedShown(logic);
  await vi.waitFor(() => expect(logic.state.settings).not.toBeNull());
  logic.prepareUi();
  starts[0].fail(new Error("Failed to fetch the module"));
  await vi.waitFor(() => expect(logic.state.loadUiState).toBe("error"));
  document.dispatchEvent(new Event("mouseup"));
  expect(starts).toHaveLength(2);
  logic.closeNotice();
  logic.openActions();
  expect(starts).toHaveLength(2);
  showUi();
  await vi.waitFor(() => expect(logic.state.loadUiState).toBe("success"));
  expect(remove).not.toHaveBeenCalled();
  expect(received).toEqual([{ type: "sidebarOpen", mode: "ribbon" }]);
});

it("shows the progress of a retry after a load that nobody waited for", async () => {
  const { logic, starts } = await setupStandby();
  await isUnsavedShown(logic);
  logic.prepareUi();
  starts[0].fail(new Error("Failed to fetch dynamically imported module"));
  await vi.waitFor(() => expect(logic.state.loadUiState).toBe("error"));
  expect(logic.state.isPersonWaiting).toBe(false);
  logic.retry();
  expect(logic.state).toMatchObject({
    loadUiState: "running",
    isPersonWaiting: true,
  });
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

it("keeps the closed request for a reload closed when the address changes", async () => {
  const { disconnectExtension, failRequests, logic } = await setupStandby();
  await isUnsavedShown(logic);
  disconnectExtension();
  // Nobody answers a page whose extension was replaced.
  failRequests("get_personal_page_status");
  logic.openActions();
  logic.closeNotice();
  window.history.pushState(null, "", "#History");
  window.dispatchEvent(new Event("hashchange"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(logic.state).toMatchObject({ isOutdated: false, isPageUnsaved: true });
});

it("checks each page of a single-page site", async () => {
  const { logic, savePage, starts, transport } = await setupStandby();
  await isUnsavedShown(logic);
  await savePage("https://en.wikipedia.org/wiki/Memex");
  window.history.pushState(null, "", "/wiki/Memex");
  await transport.callOwnModule("navigation", "handleUrlChanged", []);
  expect(logic.state.isPageUnsaved).toBe(false);
  await vi.waitFor(() => expect(starts).toHaveLength(1));
});

it("loads the UI when the page is saved from somewhere else", async () => {
  const { logic, modules, starts } = await setupStandby();
  await isUnsavedShown(logic);
  const entityCreated = (url: string) =>
    modules.pageInteractions.events.emit({
      type: "entityCreated",
      entity: buildSavedPage("page-1", getContentIdForUrl(url)),
    });
  await entityCreated("https://en.wikipedia.org/wiki/Memex");
  expect(starts).toHaveLength(0);
  await entityCreated(PAGE_URL);
  expect(starts).toHaveLength(1);
});

it("stops shortcuts and the selection after a logout, and starts them after a sign-in", async () => {
  const { logic, signIn, signOut, starts } = await setupStandby();
  await isUnsavedShown(logic);
  await signOut();
  await vi.waitFor(() => expect(logic.state.settings).toBeNull());
  pressKeys(ALT, S);
  selectText("Hypertext");
  document.dispatchEvent(new Event("mouseup"));
  expect(starts).toHaveLength(0);

  await signIn();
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
