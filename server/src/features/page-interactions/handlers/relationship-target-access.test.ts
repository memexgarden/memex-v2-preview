import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it, onTestFinished } from "vitest";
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
        params.type === "annotation" ? null : `${PAPER_URL}#${id}`,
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

  const relationshipsFor = async (sourceId: string) =>
    (
      await backend.db.query<{
        source_id: string;
        target_id: string;
        relationship_type: string | null;
      }>(
        `select source_id, target_id, relationship_type
           from public.content_entities_relationships
          where source_id = $1
          order by target_id, relationship_type`,
        [sourceId],
      )
    ).rows;

  return { backend, owner, caller, addEntity, relationshipsFor };
}

it.each([
  ["pdf", { title: PAPER_TITLE, page_count: 1 }],
  ["annotation", { text: FIRST_SENTENCE, private: true }],
  ["selector", { selector_type: "text_selector", quote: FIRST_SENTENCE }],
  ["web", { title: PAPER_TITLE, public_web_scope: "user-scoped-web" }],
  ["chatThread", { title: PAPER_TITLE }],
] as const)(
  "denies direct authenticated insert linking to another user's private %s",
  async (type, metadata) => {
    const { owner, caller, addEntity, relationshipsFor } = await setup();
    const callerSourceId = await addEntity({
      user: caller,
      type: "annotation",
      metadata: { text: FIRST_SENTENCE },
    });
    const privateTargetId = await addEntity({
      user: owner,
      type,
      metadata,
    });

    const { error } = await caller.client
      .from("content_entities_relationships")
      .insert({
        source_id: callerSourceId,
        target_id: privateTargetId,
        relationship_type: "reference",
      });

    expect(error?.code).toBe("42501");
    expect(await relationshipsFor(callerSourceId)).toEqual([]);
  },
);

it("denies direct insert to a nonexistent target and direct update to an inaccessible target", async () => {
  const { owner, caller, addEntity, relationshipsFor } = await setup();
  const callerSourceId = await addEntity({
    user: caller,
    type: "annotation",
    metadata: { text: FIRST_SENTENCE },
  });
  const callerTargetId = await addEntity({
    user: caller,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const privateTargetId = await addEntity({
    user: owner,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });

  const missingResult = await caller.client
    .from("content_entities_relationships")
    .insert({
      source_id: callerSourceId,
      target_id: randomUUID(),
      relationship_type: "reference",
    });
  expect(missingResult.error?.code).toBe("42501");
  expect(await relationshipsFor(callerSourceId)).toEqual([]);

  const validInsert = await caller.client
    .from("content_entities_relationships")
    .insert({
      source_id: callerSourceId,
      target_id: callerTargetId,
      relationship_type: "reference",
    });
  expect(validInsert.error).toBeNull();
  const beforeUpdate = await relationshipsFor(callerSourceId);
  expect(beforeUpdate).toEqual([
    {
      source_id: callerSourceId,
      target_id: callerTargetId,
      relationship_type: "reference",
    },
  ]);

  const updateResult = await caller.client
    .from("content_entities_relationships")
    .update({ target_id: privateTargetId })
    .eq("source_id", callerSourceId)
    .eq("target_id", callerTargetId);
  expect(updateResult.error?.code).toBe("42501");
  expect(await relationshipsFor(callerSourceId)).toEqual(beforeUpdate);
});

it("preserves source ownership restriction when caller owns the target", async () => {
  const { owner, caller, addEntity, relationshipsFor } = await setup();
  const ownerSourceId = await addEntity({
    user: owner,
    type: "annotation",
    metadata: { text: FIRST_SENTENCE },
  });
  const callerTargetId = await addEntity({
    user: caller,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });

  const { error } = await caller.client
    .from("content_entities_relationships")
    .insert({
      source_id: ownerSourceId,
      target_id: callerTargetId,
      relationship_type: "reference",
    });

  expect(error?.code).toBe("42501");
  expect(await relationshipsFor(ownerSourceId)).toEqual([]);
});

it("allows direct insert to own, shared-public unowned, and in-library targets", async () => {
  const { backend, owner, caller, addEntity, relationshipsFor } = await setup();
  const callerSourceId = await addEntity({
    user: caller,
    type: "annotation",
    metadata: { text: FIRST_SENTENCE },
  });
  const ownTargetId = await addEntity({
    user: caller,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const publicWebId = await addEntity({
    user: null,
    type: "web",
    metadata: { title: PAPER_TITLE },
    inLibrary: false,
  });
  const libraryTargetId = await addEntity({
    user: owner,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  await backend.db.query(
    `insert into public.user_content_entities (user_id, content_id, content_type)
     values ($1, $2, 'pdf')`,
    [caller.id, libraryTargetId],
  );

  for (const targetId of [ownTargetId, publicWebId, libraryTargetId]) {
    const { error } = await caller.client
      .from("content_entities_relationships")
      .insert({
        source_id: callerSourceId,
        target_id: targetId,
        relationship_type: "reference",
      });
    expect(error).toBeNull();
  }

  expect(
    (await relationshipsFor(callerSourceId)).map((row) => row.target_id),
  ).toEqual([ownTargetId, publicWebId, libraryTargetId].sort());
});

it("allows direct insert to a target shared by grant or public resource, and denies after revocation", async () => {
  const { backend, owner, caller, addEntity, relationshipsFor } = await setup();
  const callerSourceId = await addEntity({
    user: caller,
    type: "annotation",
    metadata: { text: FIRST_SENTENCE },
  });
  const grantedPdfId = await addEntity({
    user: owner,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const publicPdfId = await addEntity({
    user: owner,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });

  const share = await backend.callFunction<{ sharedResourceId: string }>(
    "ensure-shared-library-entry-link",
    {
      as: owner,
      body: { contentId: grantedPdfId, accessMode: "public_link_contribute" },
    },
  );
  expect(share.status).toBe(200);
  await backend.db.query(
    `insert into public.shared_resource_grants
       (shared_resource_id, grantee_user_id, role)
     values ($1, $2, 'viewer')`,
    [share.body.sharedResourceId, caller.id],
  );
  await backend.db.query(
    `insert into public.shared_resources
       (owner_user_id, resource_type, resource_id, access_mode)
     values ($1, 'library_entry', $2, 'public')`,
    [owner.id, publicPdfId],
  );

  const grantedInsert = await caller.client
    .from("content_entities_relationships")
    .insert({
      source_id: callerSourceId,
      target_id: grantedPdfId,
      relationship_type: "reference",
    });
  expect(grantedInsert.error).toBeNull();

  const publicInsert = await caller.client
    .from("content_entities_relationships")
    .insert({
      source_id: callerSourceId,
      target_id: publicPdfId,
      relationship_type: "reference",
    });
  expect(publicInsert.error).toBeNull();

  await backend.db.query(
    `update public.shared_resource_grants
        set revoked_at = now()
      where shared_resource_id = $1`,
    [share.body.sharedResourceId],
  );

  const secondCallerSourceId = await addEntity({
    user: caller,
    type: "annotation",
    metadata: { text: FIRST_SENTENCE },
  });
  const revokedInsert = await caller.client
    .from("content_entities_relationships")
    .insert({
      source_id: secondCallerSourceId,
      target_id: grantedPdfId,
      relationship_type: "reference",
    });
  expect(revokedInsert.error?.code).toBe("42501");
  expect(await relationshipsFor(secondCallerSourceId)).toEqual([]);
});

it("allows direct insert to a target matched by a shared view and denies items outside it", async () => {
  const { backend, owner, caller, addEntity, relationshipsFor } = await setup();
  const callerSourceId = await addEntity({
    user: caller,
    type: "annotation",
    metadata: { text: FIRST_SENTENCE },
  });
  const sharedPdfId = await addEntity({
    user: owner,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const unsharedChatId = await addEntity({
    user: owner,
    type: "chatThread",
    metadata: { title: PAPER_TITLE },
  });

  const view = await backend.callFunction<{ view: { id: string } }>(
    "create-view",
    {
      as: owner,
      body: {
        title: "Shared PDFs",
        scope: {
          version: 1,
          expression: { type: "contentType", contentType: "pdf" },
        },
      },
    },
  );
  expect(view.status).toBe(200);
  await backend.db.query(
    `with resource as (
       insert into public.shared_resources (owner_user_id, resource_type, view_id, access_mode)
       values ($1, 'view', $2, 'granted') returning id
     )
     insert into public.shared_resource_grants (shared_resource_id, grantee_user_id, role)
     select id, $3, 'viewer' from resource`,
    [owner.id, view.body.view.id, caller.id],
  );

  const allowed = await caller.client
    .from("content_entities_relationships")
    .insert({
      source_id: callerSourceId,
      target_id: sharedPdfId,
      relationship_type: "reference",
    });
  expect(allowed.error).toBeNull();

  const denied = await caller.client
    .from("content_entities_relationships")
    .insert({
      source_id: callerSourceId,
      target_id: unsharedChatId,
      relationship_type: "reference",
    });
  expect(denied.error?.code).toBe("42501");
  expect(await relationshipsFor(callerSourceId)).toEqual([
    {
      source_id: callerSourceId,
      target_id: sharedPdfId,
      relationship_type: "reference",
    },
  ]);
});

it("preserves trusted service_role inserts and app save-content-entity paths", async () => {
  const { backend, owner, caller, addEntity, relationshipsFor } = await setup();
  const callerSourceId = await addEntity({
    user: caller,
    type: "annotation",
    metadata: { text: FIRST_SENTENCE },
  });
  const ownerPdfId = await addEntity({
    user: owner,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });
  const callerPdfId = await addEntity({
    user: caller,
    type: "pdf",
    metadata: { title: PAPER_TITLE },
  });

  const serviceInsert = await backend.serviceClient
    .from("content_entities_relationships")
    .insert({
      source_id: callerSourceId,
      target_id: ownerPdfId,
      relationship_type: "reference",
    });
  expect(serviceInsert.error).toBeNull();
  expect(await relationshipsFor(callerSourceId)).toEqual([
    {
      source_id: callerSourceId,
      target_id: ownerPdfId,
      relationship_type: "reference",
    },
  ]);

  const ownNoteId = randomUUID();
  const allowedAppSave = await backend.callFunction("save-content-entity", {
    as: caller,
    body: {
      data: {
        id: ownNoteId,
        type: "annotation",
        content: {
          type: "doc",
          content: [
            { type: "memex-reference", attrs: { contentId: callerPdfId } },
            {
              type: "paragraph",
              content: [{ type: "text", text: FIRST_SENTENCE }],
            },
          ],
        },
        tag_ids: [],
      },
      skipEnrichmentScheduling: true,
    },
  });
  expect(allowedAppSave.status).toBe(200);
  expect(await relationshipsFor(ownNoteId)).toContainEqual({
    source_id: ownNoteId,
    target_id: callerPdfId,
    relationship_type: "reference",
  });

  const blockedNoteId = randomUUID();
  const deniedAppSave = await backend.callFunction("save-content-entity", {
    as: caller,
    body: {
      data: {
        id: blockedNoteId,
        type: "annotation",
        content: {
          type: "doc",
          content: [
            { type: "memex-reference", attrs: { contentId: ownerPdfId } },
            {
              type: "paragraph",
              content: [{ type: "text", text: FIRST_SENTENCE }],
            },
          ],
        },
        tag_ids: [],
      },
      skipEnrichmentScheduling: true,
    },
  });
  expect(deniedAppSave.status).toBe(403);
  expect(await relationshipsFor(blockedNoteId)).toEqual([]);
  const deniedRows = await backend.db.query(
    `select id from public.content_entities where id = $1
     union all select id from public.user_content_entities where content_id = $1`,
    [blockedNoteId],
  );
  expect(deniedRows.rows).toEqual([]);
});
