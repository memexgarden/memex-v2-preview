import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "~/features/core/tests/api";
import { startAgentActionServer } from "./test-agent-action-server";

it.each([
  {
    title: "between two steps of the action",
    action: { actionId: "tags.search", input: {} },
    during: "/user_tags",
  },
  {
    title: "inside the nested search",
    action: {
      actionId: "library.search",
      input: { query: "notes", searchMode: "lexical", enableRerank: false },
    },
    during: undefined,
  },
])(
  "starts no later step of a read when the caller leaves $title",
  async ({ action, during }) => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const { requests, run, runAndLeaveDuring } =
      await startAgentActionServer(backend);
    const complete = async () => {
      const start = requests.length;
      const response = await run(action);
      expect(response.status).toBe(200);
      return requests
        .slice(start)
        .filter((path) => !path.endsWith("/rpc/touch_x_sync_activity"));
    };
    // The first run can fill caches, so the second one shows the usual steps.
    await complete();
    const steps = await complete();
    const first = during ?? steps[0];
    const last = steps.at(-1)!;
    expect(steps.filter((path) => path === last)).toHaveLength(1);
    expect(last.endsWith(first)).toBe(false);

    const start = requests.length;
    await runAndLeaveDuring(action, first);
    // A complete run takes longer than the rest of the released one.
    await complete();

    expect(requests.slice(start).filter((path) => path === last)).toHaveLength(
      1,
    );
  },
);
