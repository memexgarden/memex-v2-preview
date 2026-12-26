import { expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  InstagramInteractionLogic,
  type InstagramInteractionLogicDependencies,
} from "./instagram-interaction-logic";

const POST_URL = "https://www.instagram.com/p/abc123/";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup({
  initialUserId = "user-1",
  saveContentEntity,
}: {
  initialUserId?: string;
  saveContentEntity: (args: unknown) => Promise<unknown>;
}) {
  let currentUserId: string | undefined = initialUserId;
  const captureError = vi.fn();
  const emitted: ExtUIEvent[] = [];
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => {
    emitted.push(event);
  });

  const logic = new InstagramInteractionLogic({
    readUser: () => (currentUserId ? { id: currentUserId } : null),
    bgModules: {
      auth: {
        getCurrentAuthUser: async () =>
          currentUserId ? { uid: currentUserId } : null,
      },
      settings: {
        getSettingsForSettingsRoute: async () => ({
          instagramIntegration: {
            config: { enabledSaveTypes: ["like"] },
          },
        }),
      },
      pageInteractions: { saveContentEntity },
      errorHandling: { events: { emitDetached: captureError } },
    },
  } as unknown as InstagramInteractionLogicDependencies);
  logic.attachEvents(events);

  return {
    logic,
    captureError,
    emitted,
    setUserId: (id: string | undefined) => {
      currentUserId = id;
    },
  };
}

it("finishes an accepted Instagram save after cleanup", async () => {
  const save = createDeferred<{ id: string }>();
  const saveContentEntity = vi.fn(() => save.promise);
  const { logic, captureError, emitted } = setup({ saveContentEntity });
  await logic.initialize();

  const pending = logic.saveInstagramViaInteraction({
    url: POST_URL,
    saveType: "like",
  });
  await vi.waitFor(() => {
    expect(saveContentEntity).toHaveBeenCalledTimes(1);
  });

  await logic.cleanup();
  save.resolve({ id: "entity-1" });
  await pending;

  expect(saveContentEntity).toHaveBeenCalledWith({
    data: { url: POST_URL },
    expectedUserId: "user-1",
  });
  expect(captureError).not.toHaveBeenCalled();
  expect(emitted).toMatchObject([
    {
      type: "showSaveNotification",
      notificationType: "instagram",
      status: "saving",
    },
    {
      type: "showSaveNotification",
      notificationType: "instagram",
      status: "success",
      saveRequest: { url: POST_URL, entity: { id: "entity-1" } },
    },
  ]);
});

it("reports a failed Instagram save once after cleanup and respects account ownership", async () => {
  const error = new Error("offline");

  const sameAccountSave = createDeferred<unknown>();
  const sameAccount = setup({
    saveContentEntity: vi.fn(() => sameAccountSave.promise),
  });
  await sameAccount.logic.initialize();

  const samePending = sameAccount.logic.saveInstagramViaInteraction({
    url: POST_URL,
    saveType: "like",
  });
  await vi.waitFor(() => {
    expect(sameAccount.emitted).toHaveLength(1);
  });
  await sameAccount.logic.cleanup();
  const sameExpectation = expect(samePending).rejects.toBe(error);
  sameAccountSave.reject(error);
  await sameExpectation;

  expect(sameAccount.captureError).toHaveBeenCalledTimes(1);
  expect(sameAccount.captureError).toHaveBeenCalledWith({
    type: "captureError",
    error,
    options: {
      context: "save-instagram-via-interaction",
      errorClass: "red",
    },
  });
  expect(sameAccount.emitted).toMatchObject([
    { type: "showSaveNotification", status: "saving" },
    { type: "showSaveNotification", status: "error" },
    {
      type: "showError",
      errorCategory: "red",
      message: "Error saving Instagram post (like): offline",
    },
  ]);

  const switchedAccountSave = createDeferred<unknown>();
  const switchedAccount = setup({
    saveContentEntity: vi.fn(() => switchedAccountSave.promise),
  });
  await switchedAccount.logic.initialize();

  const switchedPending = switchedAccount.logic.saveInstagramViaInteraction({
    url: POST_URL,
    saveType: "like",
  });
  await vi.waitFor(() => {
    expect(switchedAccount.emitted).toHaveLength(1);
  });
  switchedAccount.setUserId("user-2");
  await switchedAccount.logic.cleanup();
  const switchedExpectation = expect(switchedPending).rejects.toBe(error);
  switchedAccountSave.reject(error);
  await switchedExpectation;

  expect(switchedAccount.captureError).toHaveBeenCalledTimes(1);
  expect(
    switchedAccount.emitted.filter((event) => event.type === "showError"),
  ).toHaveLength(0);
});
