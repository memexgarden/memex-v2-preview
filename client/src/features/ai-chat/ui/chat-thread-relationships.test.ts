import { expect, it, vi, onTestFinished } from "vitest";
import {
  buildSteveJobsDConferenceLocalhostCopyScenario,
  STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
  steveJobsDConferenceLocalhostYoutubeEntity,
} from "./test-fixtures/steve-jobs-d-conference-localhost-copy";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";
import {
  runOnTestServer,
  setupSharedReadApp,
  seedOwnNote,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { buildPersistedSteveJobsThread } from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { ThreadPersistencePlugin } from "../logic/thread-persistence-plugin";

runOnTestServer();

async function setup() {
  const app = await setupSharedReadApp();
  app.answerOnServer("save-chat-thread");
  const plugin = new ThreadPersistencePlugin({
    storage: app.storage.aiChat,
    getCurrentUserId: async () => app.first.user.id,
    cloudFunctions: app.cloud,
    errorHandling: app.services.errorHandling,
  });
  await plugin.initialize();
  onTestFinished(() => plugin.cleanup());
  const thread = buildPersistedSteveJobsThread();
  const threadToSave = {
    ...thread,
    id: crypto.randomUUID(),
    user_id: app.first.user.id,
    agent_state: { ...thread.agent_state, revision: 0 },
    messages: [],
  };
  const links = async (sourceId: string) =>
    (
      await app.sql.query<{ target_id: string; relationship_type: string }>(
        "select target_id, relationship_type from public.content_entities_relationships where source_id=$1 order by target_id",
        [sourceId],
      )
    ).rows;
  return { ...app, plugin, threadToSave, links };
}

it("keeps previous links when a replacement includes a private target", async () => {
  const app = await setup();
  const { note, page } = await seedOwnNote(app);
  const other = await seedOwnNote({ sql: app.sql, firstUser: app.secondUser });
  const thread = app.threadToSave;
  await app.plugin.saveThread(
    { ...thread, referenceContentIds: [note, page] },
    false,
  );
  const before = await app.links(thread.id);
  expect(before).toEqual(
    [note, page]
      .sort()
      .map((target_id) => ({ target_id, relationship_type: "reference" })),
  );
  await expect(
    app.plugin.saveThread(
      {
        ...thread,
        agent_state: { ...thread.agent_state, revision: 1 },
        referenceContentIds: [page, other.note],
      },
      true,
    ),
  ).rejects.toMatchObject({ code: "42501" });
  expect(await app.links(thread.id)).toEqual(before);
  expect(app.paths).not.toContain("content_entities_relationships");
});

it("clears old references when the thread has none left", async () => {
  const app = await setup();
  const { note, page } = await seedOwnNote(app);
  const thread = app.threadToSave;
  await app.plugin.saveThread(
    { ...thread, referenceContentIds: [note, page] },
    false,
  );
  expect(await app.links(thread.id)).toHaveLength(2);
  await app.plugin.saveThread(
    {
      ...thread,
      agent_state: { ...thread.agent_state, revision: 1 },
      referenceContentIds: [],
    },
    true,
  );
  expect(await app.links(thread.id)).toEqual([]);
  expect(app.paths).not.toContain("content_entities_relationships");
});

const video = steveJobsDConferenceLocalhostYoutubeEntity;
async function setupVideo() {
  const app = await setup();
  await app.sql.query(
    "insert into public.content_entities(id,type,external_id,metadata) values ($1,'youtube',$2,$3) on conflict (id) do nothing",
    [
      video.id,
      video.external_id,
      JSON.stringify({ title: video.title, url: video.url }),
    ],
  );
  await app.sql.query(
    "insert into public.user_content_entities(user_id,content_id) values ($1,$2)",
    [app.first.user.id, video.id],
  );
  return app;
}

it("finishes saving the summary and its links after cleanup", async () => {
  const app = await setupVideo();
  const thread = app.threadToSave;
  const hold = app.holdNext("get_content_entities");
  const saving = app.plugin.saveThread(
    {
      ...thread,
      messages: buildPersistedSteveJobsThread().messages.slice(0, 1),
      referenceContentIds: [video.id],
    },
    true,
  );
  await hold.reached;
  await app.plugin.cleanup();
  hold.release();
  const saved = await saving;
  expect(saved.id).toBe(thread.id);
  expect(saved.selectorContentId).toBeTruthy();
  const links = await app.links(saved.id);
  expect(links).toHaveLength(2);
  expect(links).toEqual(
    expect.arrayContaining([
      { target_id: video.id, relationship_type: "reference" },
      { target_id: saved.selectorContentId, relationship_type: "selector" },
    ]),
  );
  expect(await app.links(saved.selectorContentId!)).toEqual([
    { target_id: video.id, relationship_type: "chunks" },
  ]);
});

it("starts a sent message and keeps saveThread durable when the view closes during the preparation", async () => {
  const persistence = await setupVideo();
  const ids = [
    steveJobsDConferenceLocalhostYoutubeEntity.id,
    "c800081d-1aad-5503-aad2-4b5f82bcd7a9",
    "8aef5012-ce21-5ce7-855b-d361345b5657",
    "40b0655a-e112-57fd-9b13-cbd4b7032cdd",
    "f9b12e4c-298f-5fb6-983f-a97a8a6807ed",
    "eaae1137-c2a7-53c4-af41-b412772c7a92",
    "8df6def7-cce4-5de6-8401-9b1554a66b7a",
    "461d95aa-8ac0-52a6-8cd3-e30fa3ac1d42",
    "58c755e9-3910-5676-97e2-95c31be1ecbc",
  ];
  const { contentEntities } = buildSteveJobsDConferenceLocalhostCopyScenario();
  for (const id of ids.slice(1)) {
    await persistence.sql.query(
      "insert into public.content_entities(id,type,user_id,external_id,metadata) values ($1,'selector',$2,$3,$4)",
      [
        id,
        persistence.first.user.id,
        video.external_id,
        JSON.stringify(contentEntities[id]),
      ],
    );
  }
  vi.stubGlobal("requestAnimationFrame", window.requestAnimationFrame);
  vi.stubGlobal("cancelAnimationFrame", window.cancelAnimationFrame);
  const ctx = await setupChatStreamLifecycleTest({
    deferPrepareReferences: true,
  });
  onTestFinished(ctx.dispose);
  const sendPromise = ctx.sendSteveJobsPrompt(1);
  const pendingPreparation = await ctx.pendingPreparations.next();
  expect(pendingPreparation.rpcOptions?.signal).toBeUndefined();

  const held = persistence.holdRequests("POST", [
    "replace_chat_thread_relationships",
  ]);
  const savePromise = persistence.plugin.saveThread(
    {
      ...persistence.threadToSave,
      id: STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
      messages: buildPersistedSteveJobsThread().messages,
      referenceContentIds: [video.id],
    },
    false,
  );
  await vi.waitFor(() => expect(held).toHaveLength(1), { timeout: 5000 });

  await ctx.logic.cleanup();
  expect(pendingPreparation.rpcContextSignal?.aborted).toBe(false);

  pendingPreparation.resolve(ctx.defaultPreparationOutput);
  await expect(sendPromise).resolves.toBeUndefined();
  expect(ctx.startRequests).toHaveLength(1);
  expect(ctx.streams.items).toHaveLength(0);
  expect(ctx.cancelledExecutionIds).toEqual([]);

  held[0].release();
  const saved = await savePromise;
  expect(saved).toEqual({
    id: STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
  });
  expect(saved.selectorContentId).toBeUndefined();
  expect(await persistence.links(saved.id)).toEqual(
    ids
      .sort()
      .map((target_id) => ({ target_id, relationship_type: "reference" })),
  );
  expect(ctx.capturedErrors).toEqual([]);
});
