import { expect, it } from "vitest";
import { libraryScope, setupViewsPage } from "./test-fixtures/views-page";

const LIST = "list_library_resources";

it("loads the replacement without waiting for a stale request", async () => {
  const { logic, holdNext, capturedErrors } = await setupViewsPage({
    savedTitle: "Current",
  });
  const gate = holdNext(LIST);
  const stale = logic.loadViews({ force: true });
  await gate.reached;
  await logic.loadViews({ force: true });
  // The stale load ends although its request still runs.
  await stale;
  expect(logic.state.views.map((view) => view.title)).toEqual(["Current"]);
  gate.fail(new Error("Old request failed"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(logic.state.loadState).toBe("success");
  expect(capturedErrors).toEqual([]);
});

it("loads the views of the new account when the account changes", async () => {
  const { logic, holdNext, storage, secondUser, signInSecondAccount, ...page } =
    await setupViewsPage({ savedTitle: "First account" });
  const gate = holdNext(LIST);
  const load = logic.loadViews({ force: true });
  await gate.reached;
  await signInSecondAccount();
  await storage.views.createView(secondUser.id, {
    title: "Second account",
    scope: libraryScope,
  });
  gate.release();
  await load;
  expect(logic.state.loadState).toBe("success");
  expect(logic.state.views.map((view) => view.title)).toEqual([
    "Second account",
  ]);
  expect(page.capturedErrors).toEqual([]);
});

it("stops the load when the page closes", async () => {
  const { logic, holdNext, capturedErrors } = await setupViewsPage();
  const gate = holdNext(LIST);
  const load = logic.loadViews({ force: true });
  await gate.reached;
  await logic.cleanup();
  // The load ends although its request still runs.
  await load;
  gate.release();
  expect(capturedErrors).toEqual([]);
});
