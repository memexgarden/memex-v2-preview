import { expect, it, onTestFinished, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SharedViewWelcomeLogic } from "./shared-view-welcome-logic";

const output = { view: { id: "shared", title: "Shared" } };

/** The welcome page with the real background modules. Only the cloud service gives test answers. */
async function setupWelcomePage() {
  const app = await setupSharedReadApp();
  const onNotViewToken = vi.fn();
  const logic = new SharedViewWelcomeLogic({
    bgModules: app.bgModules,
    token: "shared",
    initialInputs: { onNotViewToken },
  });
  onTestFinished(() => logic.cleanup());
  const hold = () => {
    const started = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<unknown>();
    onTestFinished(() => answer.resolve({}));
    app.cloud.setMockResponse("get-view", async () => {
      started.resolve();
      return answer.promise;
    });
    return { started: started.promise, answer: answer.resolve };
  };
  return { ...app, logic, onNotViewToken, hold };
}

it("reads the view again when the account changes and keeps the token", async () => {
  const { logic, onNotViewToken, hold, cloud, switchTo, second } =
    await setupWelcomePage();
  const read = hold();
  const opening = logic.initialize();
  await read.started;
  await switchTo(second);
  cloud.setMockResponse("get-view", output);
  read.answer({ view: { id: "old", title: "Old" } });
  await opening;
  expect(logic.state.viewOutput).toEqual(output);
  expect(logic.state.loadState).toBe("success");
  expect(onNotViewToken).not.toHaveBeenCalled();
});

it("rejects a token that has no view", async () => {
  const { logic, onNotViewToken, cloud } = await setupWelcomePage();
  cloud.setMockResponse("get-view", async () => {
    throw new Error("View not found");
  });
  await logic.initialize();
  expect(logic.state.loadState).toBe("error");
  expect(onNotViewToken).toHaveBeenCalledTimes(1);
});

it("releases the read when the page closes and does not reject the token", async () => {
  const { logic, onNotViewToken, hold, cloud } = await setupWelcomePage();
  const calls = vi.spyOn(cloud, "callFunction");
  const read = hold();
  const opening = logic.initialize().catch(() => undefined);
  await read.started;
  await logic.cleanup();
  await opening;
  const options = calls.mock.calls.find(
    ([name]) => name === "get-view",
  )?.[2] as { signal?: AbortSignal } | undefined;
  await expect.poll(() => options?.signal?.aborted).toBe(true);
  expect(onNotViewToken).not.toHaveBeenCalled();
});
