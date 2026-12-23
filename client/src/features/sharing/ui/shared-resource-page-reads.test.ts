import { expect, it, onTestFinished, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  SharedResourcePageLogic,
  type SharedResourcePageLogicProps,
} from "./shared-resource-page-logic";

const VISITED = "list-visited-shared-search-links";
const RESOURCE = "get-shared-resource";
const resource = (sharedResourceId: string) => ({
  resourceType: "library_entry" as const,
  contentType: "web",
  sharedResourceId,
});
const link = (sharedResourceId: string) => ({ sharedResourceId });

/** The shared page with the real background modules. Only the cloud service gives test answers. */
async function setupSharedPage() {
  const app = await setupSharedReadApp();
  const { cloud, globalLogic, firstUser } = app;
  cloud.setMockResponse(VISITED, { links: [] });
  cloud.setMockResponse(RESOURCE, async (input?: Record<string, unknown>) =>
    resource(String(input?.sharedResourceId)),
  );
  const calls = vi.spyOn(cloud, "callFunction");
  const signals = (name: string) =>
    calls.mock.calls
      .filter(([called]) => called === name)
      .map((call) => (call[2] as { signal?: AbortSignal } | undefined)?.signal);
  const inputs = {
    search: app.bgModules.search,
    hasAuthSession: true,
    currentUserId: firstUser.id,
    visitedSharedLinks: [],
    sharedResourceId: "shared-1",
    initialOptimisticLink: null,
  } as unknown as SharedResourcePageLogicProps;
  const logic = new SharedResourcePageLogic({
    globalLogic,
    initialInputs: inputs,
  } as unknown as ConstructorParameters<typeof SharedResourcePageLogic>[0]);
  onTestFinished(() => logic.cleanup());
  const change = (next: Partial<SharedResourcePageLogicProps>) =>
    logic.receiveInputs({ ...inputs, ...next });
  /** Holds the next answers of a cloud function until the test ends them. */
  const hold = (name: string) => {
    const started = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<unknown>();
    cloud.setMockResponse(name, async () => {
      started.resolve();
      return answer.promise;
    });
    onTestFinished(() => answer.resolve({ links: [] }));
    return { started: started.promise, answer };
  };
  return { ...app, logic, change, hold, signals };
}

it("keeps the newer resource when the older read ends last", async () => {
  const { logic, change, hold, cloud } = await setupSharedPage();
  const old = hold(RESOURCE);
  await logic.initialize();
  await old.started;
  cloud.setMockResponse(RESOURCE, resource("shared-2"));
  change({ sharedResourceId: "shared-2" });
  await expect.poll(() => logic.state.loadState).toBe("success");
  old.answer.reject(new Error("Old link failed"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(logic.state.resource?.sharedResourceId).toBe("shared-2");
  expect(logic.state.errorMessage).toBeNull();
});

it("reads the visited links again for another account and stops the old read", async () => {
  const { logic, change, hold, cloud, signals, globalLogic, secondUser } =
    await setupSharedPage();
  const old = hold(VISITED);
  await logic.initialize();
  await old.started;
  cloud.setMockResponse(VISITED, { links: [link("new")] });
  change({ currentUserId: secondUser.id });
  await expect
    .poll(() => logic.state.visitedSharedLinks)
    .toEqual([link("new")]);
  expect(signals(VISITED)[0]?.aborted).toBe(true);
  old.answer.resolve({ links: [link("old")] });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(globalLogic.state.visitedSharedLinks).toEqual([link("new")]);
});

it("shows the error of a failed read", async () => {
  const { logic, cloud } = await setupSharedPage();
  cloud.setMockResponse(RESOURCE, async () => {
    throw new Error("Link revoked");
  });
  await logic.initialize();
  await expect.poll(() => logic.state.loadState).toBe("error");
  expect(logic.state.errorMessage).toBe("Link revoked");
});

it("releases the visited links read when the page closes", async () => {
  const { logic, hold, signals, globalLogic } = await setupSharedPage();
  const before = globalLogic.state.visitedSharedLinks;
  const read = hold(VISITED);
  await logic.initialize();
  await read.started;
  await logic.cleanup();
  await expect.poll(() => signals(VISITED)[0]?.aborted).toBe(true);
  read.answer.resolve({ links: [link("late")] });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(globalLogic.state.visitedSharedLinks).toEqual(before);
});
