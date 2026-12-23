import { expect, it, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { HelpPageLogic } from "./logic";

it("releases the Help lookup before the profile request finishes", async () => {
  const { modules, holdNext, capturedErrors } = await setupSharedReadApp();
  const gate = holdNext("memex_get_page_user_profile");
  const logic = new HelpPageLogic({
    bgModules: { auth: modules.auth, errorHandling: modules.errorHandling },
  });
  const loading = logic.initialize();
  await gate.reached;
  let closed = false;
  const stopped = logic.cleanup().then(() => {
    closed = true;
  });
  const cancelled = expect(loading).rejects.toMatchObject({
    name: "InitializationCancelledError",
  });
  try {
    await vi.waitFor(() => expect(closed).toBe(true));
  } finally {
    gate.release();
    await Promise.all([cancelled, stopped]);
  }
  expect(capturedErrors).toEqual([]);
  expect(logic.state.user).toBeNull();
}, 30000);
