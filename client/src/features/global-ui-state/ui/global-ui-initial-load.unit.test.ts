// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { setupGlobalUILogicTest } from "./test-fixtures/global-ui-harness";

describe("global UI initial load", () => {
  it("reports a failed initial load and still finishes the initialization", async () => {
    const { globalLogic, capturedErrors } = await setupGlobalUILogicTest({
      runInitialLoad: true,
      remote: {
        auth: {
          readCachedCurrentUserForBoot: async () => {
            throw new Error("Boot read failed");
          },
          hydrateCurrentUserBootBundle: async () => null,
        },
      },
    });

    expect(globalLogic.state.loadState).toBe("error");
    expect(capturedErrors).toContainEqual(
      expect.objectContaining({
        type: "captureError",
        options: {
          context: "global-ui-state:initialize",
          errorClass: "yellow",
        },
      }),
    );
  });
});
