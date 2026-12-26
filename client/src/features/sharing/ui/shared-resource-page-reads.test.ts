import { expect, it } from "vitest";
import {
  RESOURCE,
  resource,
  setupSharedPage,
  VISITED,
} from "./test-shared-resource-page";

const link = (sharedResourceId: string) => ({ sharedResourceId });

it("keeps the newer resource when the older read ends last", async () => {
  const { logic, inputs, hold, cloud } = await setupSharedPage();
  const old = hold(RESOURCE);
  await logic.initialize();
  await old.started;
  cloud.setMockResponse(RESOURCE, resource("shared-2"));
  logic.receiveInputs({ ...inputs, sharedResourceId: "shared-2" });
  await expect.poll(() => logic.state.loadState).toBe("success");
  old.answer.reject(new Error("Old link failed"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(logic.state.resource?.sharedResourceId).toBe("shared-2");
  expect(logic.state.errorMessage).toBeNull();
});

it("reads the visited links again for another account and stops the old read", async () => {
  const { logic, inputs, hold, cloud, signals, globalLogic, secondUser } =
    await setupSharedPage();
  const old = hold(VISITED);
  await logic.initialize();
  await old.started;
  cloud.setMockResponse(VISITED, { links: [link("new")] });
  logic.receiveInputs({ ...inputs, currentUserId: secondUser.id });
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
