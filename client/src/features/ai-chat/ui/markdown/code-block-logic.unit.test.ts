import { expect, it } from "vitest";
import { CodeBlockLogic } from "./code-block-logic";

it("reports a failed code copy once when the chat closed during it", async () => {
  const copying = Promise.withResolvers<void>();
  const reportedContexts: (string | undefined)[] = [];
  // The Logic uses only the clipboard and the error events.
  const deps = {
    bgModules: {
      errorHandling: {
        events: {
          emitDetached: (event: { options?: { context?: string } }) =>
            reportedContexts.push(event.options?.context),
        },
      },
    },
    services: { clipboard: { copyText: () => copying.promise } },
    initialInputs: { source: "pnpm install" },
  } as unknown as ConstructorParameters<typeof CodeBlockLogic>[0];
  const logic = new CodeBlockLogic(deps);
  await logic.initialize();

  const copyingCode = logic.copy();
  await logic.cleanup();
  copying.reject(new Error("Write permission denied."));
  await copyingCode;

  expect(reportedContexts).toEqual(["Copy chat code block"]);
});
