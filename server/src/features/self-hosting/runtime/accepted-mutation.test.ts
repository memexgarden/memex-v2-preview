import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "~/features/core/tests/api";
import { startAgentActionServer } from "./test-agent-action-server";

const ACTIVITY = "/rpc/touch_x_sync_activity";

it("stores the view when the caller disconnects before the nested create-view call", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const { user, runAndLeaveDuring } = await startAgentActionServer(backend);
  const title = `Web pages ${crypto.randomUUID()}`;

  await runAndLeaveDuring(
    {
      actionId: "views.create",
      input: {
        title,
        scope: {
          version: 1,
          expression: { type: "contentType", contentType: "web" },
        },
      },
    },
    ACTIVITY,
  );

  const rows = await backend.waitFor(
    async () => {
      const { rows } = await backend.db.query(
        "select title from public.views where user_id = $1 and title = $2",
        [user.id, title],
      );
      return rows.length ? rows : null;
    },
    { description: "view created after disconnect" },
  );
  expect(rows).toEqual([{ title }]);
});

it("stores the setting when the caller disconnects before the settings change starts", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const { user, runAndLeaveDuring } = await startAgentActionServer(backend);
  const pattern = `blocked-${crypto.randomUUID()}.example`;

  await runAndLeaveDuring(
    { actionId: "settings.update_blocklist", input: { patterns: [pattern] } },
    ACTIVITY,
  );

  await backend.waitFor(
    async () => {
      const { rows } = await backend.db.query<{ settings: string }>(
        "select settings::text as settings from public.user_profiles where id = $1",
        [user.id],
      );
      return rows.some(({ settings }) => settings.includes(pattern)) || null;
    },
    { description: "blocklist saved after disconnect" },
  );
});
