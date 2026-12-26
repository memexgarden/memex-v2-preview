import { AIChatStorage } from "@app/common/features/ai-chat/storage/ai-chat-storage";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { expect, it, onTestFinished } from "vitest";
import type { BackendDatabase } from "../../core/database/database";
import { createTestBackend, type TestUser } from "../../core/tests/api";

const { expected } = JSON.parse(
  readFileSync(
    new URL(
      "../testing/pdf-fixtures/2406.00693v2/recording.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const PAPER_TITLE: string = expected.contentEntities[0].metadata.title;
const PAPER_ABSTRACT: string = expected.contentEntities[0].metadata.abstract;
const [FIRST_SENTENCE] = PAPER_ABSTRACT.split(/(?<=\.) /);
const PAPER_URL = "https://arxiv.org/abs/2406.00693v2";

async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const [owner, caller] = await Promise.all([
    backend.createUser(),
    backend.createUser(),
  ]);

  const addEntity = async (params: {
    user: TestUser | null;
    type: "pdf" | "annotation" | "selector" | "web" | "chatThread";
    externalId?: string | null;
    metadata?: object;
    inLibrary?: boolean;
  }) => {
    const id = randomUUID();
    await backend.db.query(
      `insert into public.content_entities (id, type, user_id, external_id, metadata)
       values ($1, $2, $3, $4, $5)`,
      [
        id,
        params.type,
        params.user?.id ?? null,
        params.externalId === undefined
          ? params.type === "annotation"
            ? null
            : `${PAPER_URL}#${id}`
          : params.externalId,
        JSON.stringify(params.metadata ?? {}),
      ],
    );
    if (params.user && params.inLibrary !== false) {
      await backend.db.query(
        `insert into public.user_content_entities (user_id, content_id, content_type)
         values ($1, $2, $3)`,
        [params.user.id, id, params.type],
      );
    }
    return id;
  };

  const addSummarySelector = (user: TestUser, threadId: string) =>
    addEntity({
      user,
      type: "selector",
      externalId: threadId,
      metadata: {
        index: 0,
        selector_type: "summary",
        quote: FIRST_SENTENCE,
        color: 1,
      },
    });

  const shareWithGrant = async (contentId: string, grantee: TestUser) => {
    const { rows } = await backend.db.query<{ id: string }>(
      `with resource as (
         insert into public.shared_resources
           (owner_user_id, resource_type, resource_id, access_mode)
         values ($1, 'library_entry', $2, 'granted')
         returning id
       )
       insert into public.shared_resource_grants
         (shared_resource_id, grantee_user_id, role)
       select id, $3, 'viewer' from resource
       returning shared_resource_id as id`,
      [owner.id, contentId, grantee.id],
    );
    return rows[0]!.id;
  };

  const relationshipsTouching = async (entityIds: string[]) =>
    (
      await backend.db.query<{
        source_id: string;
        target_id: string;
        relationship_type: string | null;
      }>(
        `select source_id, target_id, relationship_type
           from public.content_entities_relationships
          where source_id = any($1) or target_id = any($1)
          order by source_id, target_id, relationship_type nulls first`,
        [entityIds],
      )
    ).rows;

  return {
    backend,
    owner,
    caller,
    addEntity,
    addSummarySelector,
    shareWithGrant,
    relationshipsTouching,
  };
}

it("replaces multiple chat references, clears them on empty list, and preserves unrelated links", async () => {
  const {
    backend,
    owner,
    caller,
    addEntity,
    shareWithGrant,
    relationshipsTouching,
  } = await setup();
  const threadId = await addEntity({
    user: caller,
    type: "chatThread",
    metadata: { title: PAPER_TITLE },
  });
  const oldRefId = await addEntity({
    user: caller,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const newOwnRefId = await addEntity({
    user: caller,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const sharedRefId = await addEntity({
    user: owner,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  await shareWithGrant(sharedRefId, caller);
  const incomingNoteId = await addEntity({
    user: caller,
    type: "annotation",
    metadata: { text: FIRST_SENTENCE },
  });
  const unrelatedTargetId = await addEntity({
    user: caller,
    type: "web",
    metadata: { title: PAPER_TITLE },
  });

  await backend.db.query(
    `insert into public.content_entities_relationships (source_id, target_id, relationship_type)
     values ($1, $2, 'reference'),
            ($3, $1, 'reference'),
            ($1, $4, 'chunks')`,
    [threadId, oldRefId, incomingNoteId, unrelatedTargetId],
  );

  const replaceMany = await caller.client.rpc(
    "replace_chat_thread_relationships",
    {
      p_thread_id: threadId,
      p_reference_ids: [newOwnRefId, sharedRefId],
    },
  );
  expect(replaceMany.error).toBeNull();

  const expectedMany = [
    {
      source_id: incomingNoteId,
      target_id: threadId,
      relationship_type: "reference",
    },
    {
      source_id: threadId,
      target_id: newOwnRefId,
      relationship_type: "reference",
    },
    {
      source_id: threadId,
      target_id: sharedRefId,
      relationship_type: "reference",
    },
    {
      source_id: threadId,
      target_id: unrelatedTargetId,
      relationship_type: "chunks",
    },
  ].sort((a, b) =>
    `${a.source_id}:${a.target_id}:${a.relationship_type}`.localeCompare(
      `${b.source_id}:${b.target_id}:${b.relationship_type}`,
    ),
  );
  expect(await relationshipsTouching([threadId])).toEqual(expectedMany);

  const replaceEmpty = await caller.client.rpc(
    "replace_chat_thread_relationships",
    {
      p_thread_id: threadId,
      p_reference_ids: [],
    },
  );
  expect(replaceEmpty.error).toBeNull();
  expect(await relationshipsTouching([threadId])).toEqual(
    [
      {
        source_id: incomingNoteId,
        target_id: threadId,
        relationship_type: "reference",
      },
      {
        source_id: threadId,
        target_id: unrelatedTargetId,
        relationship_type: "chunks",
      },
    ].sort((a, b) =>
      `${a.source_id}:${a.target_id}:${a.relationship_type}`.localeCompare(
        `${b.source_id}:${b.target_id}:${b.relationship_type}`,
      ),
    ),
  );
});

it("replaces a single reference with an owned summary selector and chunks link", async () => {
  const { caller, addEntity, addSummarySelector, relationshipsTouching } =
    await setup();
  const threadId = await addEntity({
    user: caller,
    type: "chatThread",
    metadata: { title: PAPER_TITLE },
  });
  const firstRefId = await addEntity({
    user: caller,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const secondRefId = await addEntity({
    user: caller,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const firstSelectorId = await addSummarySelector(caller, threadId);
  const secondSelectorId = await addSummarySelector(caller, threadId);

  const firstSave = await caller.client.rpc(
    "replace_chat_thread_relationships",
    {
      p_thread_id: threadId,
      p_reference_ids: [firstRefId],
      p_selector_id: firstSelectorId,
    },
  );
  expect(firstSave.error).toBeNull();
  expect(await relationshipsTouching([threadId, firstSelectorId])).toEqual(
    [
      {
        source_id: firstSelectorId,
        target_id: firstRefId,
        relationship_type: "chunks",
      },
      {
        source_id: threadId,
        target_id: firstRefId,
        relationship_type: "reference",
      },
      {
        source_id: threadId,
        target_id: firstSelectorId,
        relationship_type: "selector",
      },
    ].sort((a, b) =>
      `${a.source_id}:${a.target_id}:${a.relationship_type}`.localeCompare(
        `${b.source_id}:${b.target_id}:${b.relationship_type}`,
      ),
    ),
  );

  const secondSave = await caller.client.rpc(
    "replace_chat_thread_relationships",
    {
      p_thread_id: threadId,
      p_reference_ids: [secondRefId],
      p_selector_id: secondSelectorId,
    },
  );
  expect(secondSave.error).toBeNull();
  expect(await relationshipsTouching([threadId, secondSelectorId])).toEqual(
    [
      {
        source_id: secondSelectorId,
        target_id: secondRefId,
        relationship_type: "chunks",
      },
      {
        source_id: threadId,
        target_id: secondRefId,
        relationship_type: "reference",
      },
      {
        source_id: threadId,
        target_id: secondSelectorId,
        relationship_type: "selector",
      },
    ].sort((a, b) =>
      `${a.source_id}:${a.target_id}:${a.relationship_type}`.localeCompare(
        `${b.source_id}:${b.target_id}:${b.relationship_type}`,
      ),
    ),
  );
});

it("rolls back atomically on failed private or revoked mixed references and preserves selector chunks", async () => {
  const {
    backend,
    owner,
    caller,
    addEntity,
    addSummarySelector,
    shareWithGrant,
    relationshipsTouching,
  } = await setup();
  const threadId = await addEntity({
    user: caller,
    type: "chatThread",
    metadata: { title: PAPER_TITLE },
  });
  const sharedPdfId = await addEntity({
    user: owner,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const sharedResourceId = await shareWithGrant(sharedPdfId, caller);
  const newOwnRefId = await addEntity({
    user: caller,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const privateTargetId = await addEntity({
    user: owner,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const summarySelectorId = await addSummarySelector(caller, threadId);

  const chat = new AIChatStorage({ storage: caller.client });
  await runBoundaryEffect(
    chat.replaceThreadRelationships({
      threadId,
      referenceIds: [sharedPdfId],
      selectorId: summarySelectorId,
    }),
  );
  const snapshotBeforeFailure = await relationshipsTouching([
    threadId,
    summarySelectorId,
  ]);
  expect(snapshotBeforeFailure).toHaveLength(3);

  const mixedPrivate = await caller.client.rpc(
    "replace_chat_thread_relationships",
    {
      p_thread_id: threadId,
      p_reference_ids: [newOwnRefId, privateTargetId],
    },
  );
  expect(mixedPrivate.error?.code).toBe("42501");
  expect(await relationshipsTouching([threadId, summarySelectorId])).toEqual(
    snapshotBeforeFailure,
  );

  await backend.db.query(
    `update public.shared_resource_grants
        set revoked_at = now()
      where shared_resource_id = $1`,
    [sharedResourceId],
  );

  await expect(
    runBoundaryEffect(
      chat.replaceThreadRelationships({
        threadId,
        referenceIds: [newOwnRefId, sharedPdfId],
      }),
    ),
  ).rejects.toMatchObject({ code: "42501" });
  expect(await relationshipsTouching([threadId, summarySelectorId])).toEqual(
    snapshotBeforeFailure,
  );
});

it("enforces thread ownership, selector ownership and shape, and authenticated-only grants", async () => {
  const {
    backend,
    owner,
    caller,
    addEntity,
    addSummarySelector,
    relationshipsTouching,
  } = await setup();
  const ownerThreadId = await addEntity({
    user: owner,
    type: "chatThread",
    metadata: { title: PAPER_TITLE },
  });
  const ownerRefId = await addEntity({
    user: owner,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const ownerSummarySelectorId = await addSummarySelector(owner, ownerThreadId);
  const callerThreadId = await addEntity({
    user: caller,
    type: "chatThread",
    metadata: { title: PAPER_TITLE },
  });
  const callerRefOneId = await addEntity({
    user: caller,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const callerRefTwoId = await addEntity({
    user: caller,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const callerNoteId = await addEntity({
    user: caller,
    type: "annotation",
    metadata: { text: FIRST_SENTENCE },
  });
  const callerSummarySelectorId = await addSummarySelector(
    caller,
    callerThreadId,
  );
  const callerTextSelectorId = await addEntity({
    user: caller,
    type: "selector",
    metadata: { selector_type: "text_selector", quote: FIRST_SENTENCE },
  });

  await backend.db.query(
    `insert into public.content_entities_relationships (source_id, target_id, relationship_type)
     values ($1, $2, 'reference'),
            ($3, $4, 'reference')`,
    [ownerThreadId, ownerRefId, callerThreadId, callerRefOneId],
  );
  const ownerBefore = await relationshipsTouching([ownerThreadId]);
  const callerBefore = await relationshipsTouching([callerThreadId]);

  const foreignThread = await caller.client.rpc(
    "replace_chat_thread_relationships",
    {
      p_thread_id: ownerThreadId,
      p_reference_ids: [callerRefOneId],
    },
  );
  expect(foreignThread.error).not.toBeNull();
  expect(foreignThread.error?.code).not.toBe("PGRST202");
  expect(await relationshipsTouching([ownerThreadId])).toEqual(ownerBefore);

  const nonChatSource = await caller.client.rpc(
    "replace_chat_thread_relationships",
    {
      p_thread_id: callerNoteId,
      p_reference_ids: [callerRefOneId],
    },
  );
  expect(nonChatSource.error).not.toBeNull();
  expect(nonChatSource.error?.code).not.toBe("PGRST202");
  expect(await relationshipsTouching([callerNoteId])).toEqual([]);

  const foreignSelector = await caller.client.rpc(
    "replace_chat_thread_relationships",
    {
      p_thread_id: callerThreadId,
      p_reference_ids: [callerRefTwoId],
      p_selector_id: ownerSummarySelectorId,
    },
  );
  expect(foreignSelector.error).not.toBeNull();
  expect(foreignSelector.error?.code).not.toBe("PGRST202");
  expect(await relationshipsTouching([callerThreadId])).toEqual(callerBefore);

  const nonSummarySelector = await caller.client.rpc(
    "replace_chat_thread_relationships",
    {
      p_thread_id: callerThreadId,
      p_reference_ids: [callerRefTwoId],
      p_selector_id: callerTextSelectorId,
    },
  );
  expect(nonSummarySelector.error).not.toBeNull();
  expect(nonSummarySelector.error?.code).not.toBe("PGRST202");
  expect(await relationshipsTouching([callerThreadId])).toEqual(callerBefore);

  const selectorWithNoRefs = await caller.client.rpc(
    "replace_chat_thread_relationships",
    {
      p_thread_id: callerThreadId,
      p_reference_ids: [],
      p_selector_id: callerSummarySelectorId,
    },
  );
  expect(selectorWithNoRefs.error).not.toBeNull();
  expect(selectorWithNoRefs.error?.code).not.toBe("PGRST202");
  expect(await relationshipsTouching([callerThreadId])).toEqual(callerBefore);

  const selectorWithManyRefs = await caller.client.rpc(
    "replace_chat_thread_relationships",
    {
      p_thread_id: callerThreadId,
      p_reference_ids: [callerRefOneId, callerRefTwoId],
      p_selector_id: callerSummarySelectorId,
    },
  );
  expect(selectorWithManyRefs.error).not.toBeNull();
  expect(selectorWithManyRefs.error?.code).not.toBe("PGRST202");
  expect(await relationshipsTouching([callerThreadId])).toEqual(callerBefore);

  const roles = await backend.db.query(
    `select role_name, has_function_privilege(
         role_name, 'public.replace_chat_thread_relationships(uuid,uuid[],uuid)', 'execute'
       ) as allowed
       from unnest(array['anon','authenticated','service_role']) as roles(role_name)
       order by role_name`,
  );
  expect(roles.rows).toEqual([
    { role_name: "anon", allowed: false },
    { role_name: "authenticated", allowed: true },
    { role_name: "service_role", allowed: false },
  ]);

  const anonClient = createClient<BackendDatabase>(
    backend.stack.baseUrl,
    backend.stack.publishableKey,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const anonCall = await anonClient.rpc("replace_chat_thread_relationships", {
    p_thread_id: callerThreadId,
    p_reference_ids: [callerRefTwoId],
  });
  expect(anonCall.error).not.toBeNull();
  expect(await relationshipsTouching([callerThreadId])).toEqual(callerBefore);
});

it("keeps one complete set of links when two saves race", async () => {
  const { caller, addEntity, relationshipsTouching } = await setup();
  const thread = await addEntity({ user: caller, type: "chatThread" });
  const targets = await Promise.all(
    Array.from({ length: 4 }, () =>
      addEntity({
        user: caller,
        type: "pdf",
        metadata: { title: PAPER_TITLE },
      }),
    ),
  );
  const sets = [targets.slice(0, 2), targets.slice(2)];
  const results = await Promise.all(
    sets.map((ids) =>
      caller.client.rpc("replace_chat_thread_relationships", {
        p_thread_id: thread,
        p_reference_ids: ids,
      }),
    ),
  );
  for (const result of results) expect(result.error).toBeNull();
  const links = await relationshipsTouching([thread]);
  expect(sets.map((ids) => ids.toSorted())).toContainEqual(
    links.map((link) => link.target_id).toSorted(),
  );
});
