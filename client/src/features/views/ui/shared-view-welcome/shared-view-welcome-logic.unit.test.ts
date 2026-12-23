import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { GetViewOutput } from "@app/common/features/views/types";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type { RpcCallOptions } from "@/features/web-extension-rpc/types";
import { buildView } from "../test-views-route-logic";
import {
  SharedViewWelcomeLogic,
  type SharedViewWelcomeLogicDeps,
} from "./shared-view-welcome-logic";

const output = {
  view: buildView("shared"),
  canJoinAsCollaborator: true,
} as unknown as GetViewOutput;

function setup(
  getView: (input: unknown, options: RpcCallOptions) => Promise<GetViewOutput>,
) {
  const onNotViewToken = vi.fn();
  const logic = new SharedViewWelcomeLogic({
    bgModules: { search: { getView } },
    token: "shared",
    initialInputs: { onNotViewToken },
  } as unknown as SharedViewWelcomeLogicDeps & {
    initialInputs: { onNotViewToken: () => void };
  });
  onTestFinished(() => logic.cleanup());
  return { logic, onNotViewToken };
}

describe("SharedViewWelcomeLogic reads", () => {
  it("reads the view again when the account changes and keeps the token", async () => {
    let reads = 0;
    const { logic, onNotViewToken } = setup(async () => {
      if (++reads === 1) throw new AccountChangedError();
      return output;
    });
    await logic.initialize();
    expect(logic.state.viewOutput).toEqual(output);
    expect(logic.state.loadState).toBe("success");
    expect(onNotViewToken).not.toHaveBeenCalled();
  });

  it("rejects a token that has no view", async () => {
    const { logic, onNotViewToken } = setup(async () => {
      throw new Error("View not found");
    });
    await logic.initialize();
    expect(logic.state.loadState).toBe("error");
    expect(onNotViewToken).toHaveBeenCalledTimes(1);
  });

  it("releases the read when the page closes and does not reject the token", async () => {
    const started = Promise.withResolvers<AbortSignal | undefined>();
    const { logic, onNotViewToken } = setup((_input, options) => {
      started.resolve(options.signal);
      return new Promise(() => {});
    });
    const opening = logic.initialize().catch(() => undefined);
    const signal = await started.promise;
    await logic.cleanup();
    await opening;
    expect(signal?.aborted).toBe(true);
    expect(onNotViewToken).not.toHaveBeenCalled();
  });
});
