import { expect, it, vi } from "vitest";
import { HelpPageLogic } from "./logic";

it("discards a late user error after Help closes", async () => {
  let fail!: (error: Error) => void;
  const emitDetached = vi.fn();
  const logic = new HelpPageLogic({
    bgModules: {
      auth: {
        getCurrentUser: () =>
          new Promise((_, reject) => {
            fail = reject;
          }),
      },
      errorHandling: { events: { emitDetached } },
    },
  });
  const loading = logic.initialize();
  await vi.waitFor(() => expect(fail).toBeDefined());
  const stopped = logic.cleanup();
  fail(new Error("offline"));
  await expect(loading).rejects.toMatchObject({
    name: "InitializationCancelledError",
  });
  await stopped;
  expect(emitDetached).not.toHaveBeenCalled();
});
