// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildPageEntity,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

afterEach(() => {
  vi.useRealTimers();
});

describe("global UI save notification", () => {
  it("hides a notification without a save request after two seconds", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    vi.useFakeTimers();

    globalLogic.showSaveNotification({ type: "image", status: "success" });
    expect(globalLogic.state.saveNotification).toEqual({
      type: "image",
      status: "success",
      saveRequest: undefined,
      closing: false,
    });

    vi.advanceTimersByTime(2000);
    expect(globalLogic.state.saveNotification?.closing).toBe(true);
    vi.advanceTimersByTime(220);
    expect(globalLogic.state.saveNotification).toBeUndefined();
  });

  it("keeps saving and error notifications open", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    vi.useFakeTimers();

    globalLogic.showSaveNotification({ type: "tweet", status: "saving" });
    vi.advanceTimersByTime(10_000);
    expect(globalLogic.state.saveNotification?.status).toBe("saving");

    globalLogic.showSaveNotification({ type: "tweet", status: "error" });
    vi.advanceTimersByTime(10_000);
    expect(globalLogic.state.saveNotification).toMatchObject({
      status: "error",
      closing: false,
    });
  });

  it("pauses the feed save timer while the user hovers the notification", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    vi.useFakeTimers();
    const entity = buildPageEntity("page-1");
    const saveRequest = { id: "page-1", url: entity.url };

    globalLogic.showSaveNotification({
      type: "tweet",
      status: "saving",
      saveRequest,
    });
    globalLogic.showSaveNotification({
      type: "tweet",
      status: "success",
      saveRequest: { ...saveRequest, entity },
    });
    expect(globalLogic.state.contentEntities["page-1"]).toBeDefined();

    vi.advanceTimersByTime(3000);
    globalLogic.setSaveNotificationInteraction("hover", true);
    vi.advanceTimersByTime(10_000);
    expect(globalLogic.state.saveNotification?.closing).toBe(false);

    globalLogic.setSaveNotificationInteraction("hover", false);
    vi.advanceTimersByTime(1999);
    expect(globalLogic.state.saveNotification?.closing).toBe(false);
    vi.advanceTimersByTime(1);
    expect(globalLogic.state.saveNotification?.closing).toBe(true);
  });

  it("does not let an older settled save replace a newer notification", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const first = { id: "page-1", url: "https://example.com/1" };
    const second = { id: "page-2", url: "https://example.com/2" };

    globalLogic.showSaveNotification({
      type: "tweet",
      status: "saving",
      saveRequest: first,
    });
    globalLogic.showSaveNotification({
      type: "tweet",
      status: "saving",
      saveRequest: second,
    });
    globalLogic.showSaveNotification({
      type: "tweet",
      status: "error",
      saveRequest: first,
    });

    expect(globalLogic.state.saveNotification).toMatchObject({
      status: "saving",
      saveRequest: second,
    });
  });

  it("opens the tag picker only for a notification with a save request", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();

    globalLogic.showSaveNotification({ type: "image", status: "success" });
    expect(globalLogic.openSaveNotificationTagPicker()).toBe(false);

    const saveRequest = { id: "page-1", url: "https://example.com/1" };
    globalLogic.showSaveNotification({
      type: "tweet",
      status: "saving",
      saveRequest,
    });
    expect(globalLogic.openSaveNotificationTagPicker()).toBe(true);
    expect(globalLogic.state.saveNotificationTagPicker).toMatchObject({
      requestId: "page-1",
      selectedTagIds: [],
      pendingTagIds: [],
      saving: true,
    });

    globalLogic.closeSaveNotificationTagPicker();
    expect(globalLogic.state.saveNotificationTagPicker).toBeFalsy();
  });

  it("stops the hide timer on cleanup", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    vi.useFakeTimers();

    globalLogic.showSaveNotification({ type: "image", status: "success" });
    await globalLogic.cleanup();
    vi.advanceTimersByTime(5000);

    expect(globalLogic.state.saveNotification?.closing).toBe(false);
  });
});
