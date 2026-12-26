import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "~/features/core/tests/api";
import { generateTestApiKey } from "~/features/core/tests/test-app-paths";
import { startAgentActionServer } from "./test-agent-action-server";

// The first query of an MCP request finds the owner of its API key.
const SIGN_IN = "/user_profiles";

function toolCall(name: string, path: string, input: object) {
  return {
    jsonrpc: "2.0",
    id: crypto.randomUUID(),
    method: "tools/call",
    params: { name, arguments: { path, input } },
  };
}

async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const server = await startAgentActionServer(backend);
  const apiKey = await generateTestApiKey(server.user);
  const toRequest = (body: unknown) => ({
    path: "/api/mcp",
    headers: {
      accept: "application/json, text/event-stream",
      "x-api-key": apiKey,
    },
    body,
  });
  return { ...server, backend, toRequest };
}

it.each([
  { title: "a write", before: [] },
  {
    title: "a batch that also reads",
    before: [toolCall("read", "views.list", {})],
  },
])(
  "stores the view of $title when the caller leaves during sign-in",
  async ({ before }) => {
    const { backend, user, sendAndLeaveDuring, toRequest } = await setup();
    const title = `Web pages ${crypto.randomUUID()}`;
    const create = toolCall("write", "views.create", {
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

it.each([
  { title: "tag list", actionId: "tags.search", input: {} },
  {
    title: "search",
    actionId: "library.search",
    input: { query: "notes", searchMode: "lexical", enableRerank: false },
  },
  { title: "list of shared links", actionId: "sharing.list_links", input: {} },
])(
  "starts no step of a $title when the caller leaves during sign-in",
  async ({ actionId, input }) => {
    const { backend, user, requests, send, sendAndLeaveDuring, toRequest } =
      await setup();
    // The shared link actions are in a private beta.
    await backend.db.query(
      `update public.user_profiles
        set beta_channel = true,
            settings = jsonb_set(settings, '{featureFlags}', '{"sharingViews":true}')
      where id = $1`,
      [user.id],
    );
    const read = toRequest(toolCall("read", actionId, input));

    const complete = async () => {
      const start = requests.length;
      const response = await send(read);
      expect(response.status).toBe(200);
      const { result } = await response.json();
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      return requests.slice(start);
    };

    await sendAndLeaveDuring(read, SIGN_IN);
    // A complete request takes longer than the rest of the released one.
    await complete();
    const beforeLast = requests.slice();
    const steps = await complete();

    const last = steps.at(-1)!;
    const countLast = (paths: string[]) =>
      paths.filter((path) => path === last).length;
    expect(countLast(beforeLast)).toBe(countLast(steps));
  },
);

it("does not run or replay a finished write when the client reconnects", async () => {
  const {
    backend,
    user,
    requests,
    serverOrigin,
    send,
    sendAndLeaveDuring,
    toRequest,
  } = await setup();
  const title = `Web pages ${crypto.randomUUID()}`;
  const countViews = async () => {
    const { rows } = await backend.db.query(
      "select title from public.views where user_id = $1 and title = $2",
      [user.id, title],
    );
    return rows.length;
  };
  await sendAndLeaveDuring(
    toRequest(
      toolCall("write", "views.create", {
        title,
        scope: {
          version: 1,
          expression: { type: "contentType", contentType: "web" },
        },
      }),
    ),
    SIGN_IN,
  );
  await backend.waitFor(async () => (await countViews()) || null, {
    description: "view created after disconnect",
  });
  const list = toRequest(toolCall("read", "views.list", {}));
  const complete = async () => {
    const start = requests.length;
    const response = await send(list);
    expect(response.status).toBe(200);
    await response.json();
    return requests.slice(start);
  };
  const readSteps = (paths: string[]) =>
    paths.filter((path) => !path.endsWith(SIGN_IN)).sort();
  // A complete request takes longer than the rest of the released write.
  await complete();
  const listSteps = readSteps(await complete());

  const start = requests.length;
  const stream = new AbortController();
  onTestFinished(() => stream.abort());
  let replayed = "";
  let status: number | undefined;
  const reconnected = fetch(`${serverOrigin}${list.path}`, {
    headers: { ...list.headers, "last-event-id": "1" },
    signal: stream.signal,
  })
    .then(async (response) => {
      ({ status } = response);
      for await (const chunk of response.body!) {
        replayed += new TextDecoder().decode(chunk);
      }
    })
    .catch((error: Error) => {
      if (error.name !== "AbortError") throw error;
    });
  await backend.waitFor(
    async () => requests.slice(start).some((path) => path.endsWith(SIGN_IN)),
    { description: "sign-in of the reconnected client" },
  );
  await complete();
  // The stream has no event, but its headers arrive.
  await expect.poll(() => status, { timeout: 10_000 }).toBe(200);
  stream.abort();
  await reconnected;

  expect(replayed).toBe("");
  expect(readSteps(requests.slice(start))).toEqual(listSteps);
  expect(await countViews()).toBe(1);
});
