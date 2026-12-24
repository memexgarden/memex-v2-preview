// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { ContentViewerPageLogic } from "./content-viewer-page-logic";
import {
  createTestContentViewerInputs,
  createTestEntity,
  createTestResolution,
} from "./test-content-viewer-page";

const UNSAVED = createTestEntity("one", { unsaved: true });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A viewer page whose save of the unsaved document ends when the test says so. */
async function setupSavingPage(userId: string | null = "me") {
  const page = createTestContentViewerInputs({
    url: "https://example.com/one",
  });
  page.signIn(userId);
  const { logic } = await setupLogicTest(
    {},
    () => new ContentViewerPageLogic({ initialInputs: page.initialInputs }),
  );
  await vi.waitFor(() => expect(logic.state.loadState).not.toBe("running"));
  page.emitted.length = 0;
  const save = Promise.withResolvers<typeof UNSAVED>();
  page.answers.save = () => save.promise;
  logic.setResolution(createTestResolution(UNSAVED));
  await vi.waitFor(() => expect(page.calls.saved).toHaveLength(1));
  const messages = () =>
    page.emitted.flatMap((event) =>
      event.type === "showError" ? [event.message] : [],
    );
  const saveAgain = async () => {
    logic.setResolution(null);
    logic.setResolution(createTestResolution(UNSAVED));
    await settle();
  };
  return { ...page, logic, save, messages, saveAgain };
}

it("keeps a document that was saved for the previous account out of the next one", async () => {
  const page = await setupSavingPage();
  expect(page.calls.expectedUserIds).toEqual(["me"]);
  page.signIn("other");
  page.save.resolve(createTestEntity("saved-one"));
  await settle();
  expect(page.calls.cached).toEqual([]);
  expect(page.calls.activated).toEqual([]);
  expect(page.calls.routes).toEqual([]);
  expect(page.logger.entries).toEqual([]);

  await page.saveAgain();
  expect(page.calls.expectedUserIds).toEqual(["me", "other"]);
});

it("saves a chat link that is opened by its URL for the account that opened it", async () => {
  const page = createTestContentViewerInputs({
    url: "https://chatgpt.com/share/one",
  });
  // A route load needs a storage, but only a PDF reads it.
  Object.assign(page.initialInputs.context, { storage: {} });
  page.answers.save = async () =>
    createTestEntity("saved-chat", { type: "chatgpt" });
  const { logic } = await setupLogicTest(
    {},
    () => new ContentViewerPageLogic({ initialInputs: page.initialInputs }),
  );
  await vi.waitFor(() => expect(logic.state.loadState).toBe("success"));
  expect(page.calls.expectedUserIds).toEqual(["me"]);
  expect(page.calls.cached).toEqual(["saved-chat"]);
});

it("shows the saved document when the user loads during the save", async () => {
  const page = await setupSavingPage(null);
  page.signIn("me");
  page.save.resolve(createTestEntity("saved-one"));
  await settle();
  expect(page.calls.cached).toEqual(["saved-one"]);
});

it("shows one message for a failed save and logs it one time", async () => {
  const page = await setupSavingPage();
  page.save.reject(new Error("offline"));
  await settle();
  expect(page.messages()).toEqual(["Could not save this document."]);
  expect(page.logger.entries.map(({ message }) => message)).toEqual([
    "Error auto-saving viewer entity",
  ]);
});

it.each([
  {
    label: "the page closed",
    leave: (page: Awaited<ReturnType<typeof setupSavingPage>>) =>
      page.logic.cleanup(),
  },
  {
    label: "another document opened",
    leave: async (page: Awaited<ReturnType<typeof setupSavingPage>>) =>
      page.logic.setResolution(createTestResolution(createTestEntity("two"))),
  },
  {
    label: "the account changed",
    leave: async (page: Awaited<ReturnType<typeof setupSavingPage>>) =>
      page.signIn("other"),
  },
])("only logs a failed save after $label", async ({ leave }) => {
  const page = await setupSavingPage();
  await leave(page);
  page.save.reject(new Error("offline"));
  await settle();
  expect(page.messages()).toEqual([]);
  expect(page.logger.entries).toHaveLength(1);
});
