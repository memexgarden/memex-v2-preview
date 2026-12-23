import { describe, expect, it } from "vitest";
import type { MemexActionId } from "@app/common/features/agent-actions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runHandlerEffect } from "../../core/handlers/handler-effect";
import { AgentActionsLogic } from "./agent-actions-logic";

function setup() {
  const controller = new AbortController();
  const activity = Promise.withResolvers<void>();
  const activityStarted = Promise.withResolvers<void>();
  const nestedStarted = Promise.withResolvers<{
    name: string;
    signal?: AbortSignal;
  }>();
  const nested = Promise.withResolvers<unknown>();
  const finished: string[] = [];
  const deps = {
    userId: "user-1",
    request: new Request("https://memex.example.com/execute-action", {
      method: "POST",
      signal: controller.signal,
    }),
    mcpRuntimeWorkflow: {
      touchXSyncActivity: () => {
        activityStarted.resolve();
        return activity.promise;
      },
    },
    invokeRegisteredFunction: async (
      name: string,
      _input: unknown,
      options?: { signal?: AbortSignal },
    ) => {
      nestedStarted.resolve({ name, signal: options?.signal });
      const output = await nested.promise;
      finished.push(name);
      return output;
    },
  } as unknown as FunctionHandlerDeps;
  return {
    controller,
    activity,
    activityStarted,
    nestedStarted,
    nested,
    finished,
    run: (actionId: MemexActionId, input: Record<string, unknown>) =>
      runHandlerEffect(
        new AgentActionsLogic(deps).execute({ actionId, input }),
        deps.request,
      ),
  };
}

describe("AgentActionsLogic when the caller disconnects", () => {
  it.each([
    ["billing.checkout", { planId: "plan-1" }, "checkout"],
    ["views.create", { title: "Web pages" }, "create-view"],
    ["content.get", { url: "https://example.com/" }, "get-content"],
  ] as const)(
    "finishes %s when the disconnect comes before its nested call",
    async (actionId, input, name) => {
      const world = setup();
      const result = world.run(actionId, input);
      // The abandoned wait reports the disconnect. The write itself still runs.
      const settled = expect(result).rejects.toMatchObject({ httpStatus: 499 });
      await world.activityStarted.promise;
      world.controller.abort();
      world.activity.resolve();
      world.nested.resolve({ ok: true });
      await settled;
      expect(world.finished).toEqual([name]);
      expect((await world.nestedStarted.promise).signal).toBeUndefined();
    },
  );
});
