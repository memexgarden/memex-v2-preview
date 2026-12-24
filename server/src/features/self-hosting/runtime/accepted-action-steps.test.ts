import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "~/features/core/tests/api";
import { createTestTag } from "~/features/core/tests/test-app-paths";
import { startAgentActionServer } from "./test-agent-action-server";

async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const server = await startAgentActionServer(backend);
  return { ...server, backend };
}

it("puts the tag in its new folder when the caller leaves while the folder is made", async () => {
  const { backend, user, runAndLeaveDuring } = await setup();
  const tagName = `Tag ${crypto.randomUUID()}`;
  const folderName = `Folder ${crypto.randomUUID()}`;
  const tagId = await createTestTag(user, tagName);

  await runAndLeaveDuring(
    { actionId: "tags.ensure_in_folder", input: { tagName, folderName } },
    "/user_folders",
  );

  const members = await backend.waitFor(
    async () => {
      const { rows } = await backend.db.query<{ members: { id: string }[] }>(
        "select members from public.user_folders where user_id = $1 and name = $2",
        [user.id, folderName],
      );
      return rows[0]?.members.length ? rows[0].members : null;
    },
    { description: "tag in the folder after disconnect" },
  );
  expect(members).toEqual([expect.objectContaining({ id: tagId })]);
});

it("deletes the thread when the caller leaves after the first delete", async () => {
  const { backend, user, runAndLeaveDuring } = await setup();
  const { data: thread, error } = await user.client
    .from("content_entities")
    .insert({ type: "chatThread", user_id: user.id })
    .select("id")
    .single();
  if (error) throw error;
  const threadId = thread.id;
  const { error: libraryError } = await user.client
    .from("user_content_entities")
    .insert({ user_id: user.id, content_id: threadId });
  if (libraryError) throw libraryError;

  await runAndLeaveDuring(
    { actionId: "agent.threads.delete", input: { threadId } },
    "/user_content_entities",
  );

  await backend.waitFor(
    async () => {
      const { rows } = await backend.db.query(
        "select id from public.content_entities where id = $1 and user_id = $2",
        [threadId, user.id],
      );
      return rows.length === 0;
    },
    { description: "thread deleted after disconnect" },
  );
});

it("deletes the thread with its summary when a failed delete runs again", async () => {
  const { backend, user, failNext, run } = await setup();
  const [threadId, summaryId] = [crypto.randomUUID(), crypto.randomUUID()];
  const { error } = await user.client.from("content_entities").insert([
    { id: threadId, type: "chatThread", user_id: user.id },
    {
      id: summaryId,
      type: "selector",
      user_id: user.id,
      metadata: { selector_type: "summary" },
    },
  ]);
  if (error) throw error;
  const { error: libraryError } = await user.client
    .from("user_content_entities")
    .insert(
      [threadId, summaryId].map((id) => ({ user_id: user.id, content_id: id })),
    );
  if (libraryError) throw libraryError;
  const { error: linkError } = await user.client
    .from("content_entities_relationships")
    .insert({
      source_id: threadId,
      target_id: summaryId,
      relationship_type: "selector",
    });
  if (linkError) throw linkError;
  const action = { actionId: "agent.threads.delete", input: { threadId } };

  failNext({ method: "DELETE", path: "/content_entities" });
  expect((await run(action)).ok).toBe(false);
  const repeated = await run(action);

  expect(await repeated.json()).toMatchObject({ output: { deleted: true } });
  const { rows } = await backend.db.query(
    "select id from public.content_entities where id = any($1)",
    [[threadId, summaryId]],
  );
  expect(rows).toEqual([]);
});

it("answers a failed action only after its other write is finished", async () => {
  const { backend, user, holdAnswer, run } = await setup();
  const tagId = await createTestTag(user, `Tag ${crypto.randomUUID()}`);
  const { data: content, error } = await user.client
    .from("content_entities")
    .insert({ type: "chatThread", user_id: user.id })
    .select("id")
    .single();
  if (error) throw error;
  const { error: tagError } = await user.client
    .from("user_content_entity_tags")
    .insert({ user_id: user.id, content_entity_id: content.id, tag_id: tagId });
  if (tagError) throw tagError;
  const write = holdAnswer("/user_content_entity_tags");

  // The write for the ID that no content can have fails at once.
  let answered = false;
  const result = run({
    actionId: "tags.remove_from_contents",
    input: { contentIds: [content.id, "not-a-content-id"], tagId },
  }).finally(() => (answered = true));
  await write.held.promise;
  // Another complete request gives an early answer the time to arrive.
  await run({ actionId: "tags.search", input: {} });
  expect(answered).toBe(false);

  write.release.resolve();
  const response = await result;

  expect(response.ok).toBe(false);
  const { rows } = await backend.db.query(
    "select tag_id from public.user_content_entity_tags where user_id = $1 and content_entity_id = $2",
    [user.id, content.id],
  );
  expect(rows).toEqual([]);
});

it.each([
  {
    actionId: "tags.remove_from_contents",
    input: { contentIds: [crypto.randomUUID()], tagId: 5 },
    message: "tagId must be a string",
  },
  {
    actionId: "views.enqueue_auto_tag_backfill",
    input: {},
    message: "viewId is required",
  },
  {
    actionId: "agent.threads.delete",
    input: {},
    message: "threadId is required",
  },
  {
    actionId: "notes.create",
    input: { contentId: crypto.randomUUID() },
    message: "Provide at least one of textRange or timeRange",
  },
  {
    actionId: "settings.update",
    input: { updates: [{ path: "mcpServer.config", value: {} }] },
    message: "Unsupported or sensitive setting path: mcpServer.config",
  },
])(
  "refuses $actionId with the input error",
  async ({ actionId, input, message }) => {
    const { run } = await setup();

    const response = await run({ actionId, input });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ message });
  },
);
