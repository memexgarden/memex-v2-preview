import { expect, it } from "vitest";
import { generateTestApiKey } from "~/features/core/tests/test-app-paths";
import { startAgentActionServer } from "./test-agent-action-server";

// The first query of an MCP request finds the owner of its API key.
const SIGN_IN = "/user_profiles";

function toolCall(name: string, actionId: string, input: object) {
  return {
    jsonrpc: "2.0",
    id: crypto.randomUUID(),
    method: "tools/call",
    params: { name, arguments: { actionId, input } },
  };
}

async function setup() {
  const server = await startAgentActionServer();
  const apiKey = await generateTestApiKey(server.user);
  const toRequest = (body: unknown) => ({
    path: "/api/mcp",
    headers: {
      accept: "application/json, text/event-stream",
      "x-api-key": apiKey,
    },
    body,
  });
  return { ...server, toRequest };
}

it.each([
  { title: "a write", before: [] },
  {
    title: "a batch that also reads",
    before: [toolCall("read_action", "views.list", {})],
  },
])(
  "stores the view of $title when the caller leaves during sign-in",
  async ({ before }) => {
    const { backend, user, sendAndLeaveDuring, toRequest } = await setup();
    const title = `Web pages ${crypto.randomUUID()}`;
    const create = toolCall("write_action", "views.create", {
      title,
      scope: {
        version: 1,
        expression: { type: "contentType", contentType: "web" },
      },
    });

    await sendAndLeaveDuring(
      toRequest(before.length ? [...before, create] : create),
      SIGN_IN,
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
  },
);

it("starts no step of a read when the caller leaves during sign-in", async () => {
  const { requests, send, sendAndLeaveDuring, toRequest } = await setup();
  const search = toRequest(toolCall("read_action", "tags.search", {}));
  const isTagQuery = (path: string) => path.endsWith("/user_tags");

  await sendAndLeaveDuring(search, SIGN_IN);
  // A complete request takes longer than the rest of the released one.
  const response = await send(search);

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    jsonrpc: "2.0",
    result: { structuredContent: { output: { tags: [] } } },
  });
  expect(requests.filter(isTagQuery)).toHaveLength(1);
});
