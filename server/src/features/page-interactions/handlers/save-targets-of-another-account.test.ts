/**
 * Backend entries: `execute-action` and `save-content-entity`. Two accounts
 * use the real handlers and the real database. A save cannot link to an item
 * that its user cannot open, and it cannot tell whether that item exists.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  acceptSaves,
  addItem,
  addTag,
  createAccount,
  grant,
  highlight,
  link,
  linksOf,
  note,
  query,
  readAll,
  REFUSAL,
  sharePage,
  startBackend,
  stopBackend,
} from "./test-save-targets";

vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => startBackend(), 180_000);
afterAll(stopBackend);

const TAG_NOT_FOUND = {
  status: 400,
  body: expect.objectContaining({ message: "Tag not found" }),
};

it("refuses a new note on an item that the user cannot open, and stores nothing", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const targets = {
    pdf: await addItem(owner, "pdf", { title: "A contract" }),
    "private note": await addItem(owner, "annotation", {
      text: "A secret",
      private: true,
    }),
    "personal page": await addItem(owner, "web", {
      title: "An inbox",
      public_web_scope: "user-scoped-web",
    }),
    highlight: await addItem(owner, "selector", {
      selector_type: "drawing",
      quote: "A secret area",
    }),
    chat: await addItem(owner, "chatThread", { title: "A chat" }),
    "missing item": randomUUID(),
  };
  const before = await readAll();

  for (const [name, contentId] of Object.entries(targets)) {
    const created = await user.act("notes.create", {
      contentId,
      textRange: { quote: "A passage" },
      text: "A thought",
    });
    expect(created, name).toEqual(REFUSAL);
  }
  expect(await readAll()).toEqual(before);
});

it("refuses each other way to link a save to an item of another account", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const pdfId = await addItem(owner, "pdf", { title: "A contract" });
  const ownId = await addItem(user, "pdf", { title: "Own" });
  const shareId = await sharePage(
    owner,
    await addItem(owner, "pdf", { title: "Shared" }),
  );
  const [{ resource_id: sharedId }] = await query<{
    resource_id: string;
  }>("select resource_id from public.shared_resources where id = $1", [
    shareId,
  ]);
  const clientReferenceId = randomUUID();
  const containing = (entity: object) => ({
    unsavedReferences: [{ clientReferenceId, entity }],
  });
  const saves = {
    "a reference in the text": note(pdfId),
    "a related item": note(ownId, { relatedContentIds: [pdfId] }),
    "a drawing": { data: highlight(pdfId) },
    "a text highlight": {
      data: highlight(pdfId, { selector_type: "text_selector" }),
    },
    "a highlight in a note": note(clientReferenceId, {
      unsavedReferences: [{ clientReferenceId, entity: highlight(pdfId) }],
    }),
    "the ID in the data of a highlight": note(pdfId, {
      unsavedReferences: [
        { clientReferenceId, entity: { ...highlight(ownId), id: pdfId } },
      ],
    }),
    "a highlight in a highlight": {
      data: highlight(ownId),
      ...containing(highlight(pdfId)),
    },
    "a note in a note": note(ownId, containing(note(pdfId).data)),
    "a note in a highlight": {
      data: highlight(ownId),
      ...containing(note(pdfId).data),
    },
    // The save does not replace IDs in the text of a note that it contains.
    "a note in a note, next to an item with the ID": note(ownId, {
      unsavedReferences: [
        {
          clientReferenceId: pdfId,
          entity: { type: "rumbleChannel", title: "New" },
        },
        { clientReferenceId, entity: note(pdfId).data },
      ],
    }),
    "a note in a note, with a receipt": note(ownId, {
      responseMode: "receipt",
      ...containing(note(pdfId).data),
    }),
    "a second item next to a shared one": note(sharedId, {
      sharedResourceId: shareId,
      relatedContentIds: [pdfId],
    }),
    "a save that answers with a receipt": note(pdfId, {
      responseMode: "receipt",
    }),
  };
  const before = await readAll();

  for (const [name, save] of Object.entries(saves)) {
    expect(await user.call("save-content-entity", save), name).toEqual(REFUSAL);
  }
  const batch = await user.call("save-content-entity", {
    items: [note(pdfId), saves["a note in a note"]],
  });
  const refused = {
    ok: false,
    error: REFUSAL.body.message,
    errorCode: REFUSAL.body.errorCode,
  };
  expect(batch.body).toEqual({ results: [refused, refused] });
  expect(await readAll()).toEqual(before);

  // A contained item cannot contain another one, whoever owns the target.
  const nested = { ...note(ownId).data, ...containing(note(pdfId).data) };
  const answer = await user.call(
    "save-content-entity",
    note(ownId, containing(nested)),
  );
  expect(answer.status).toBe(500);
  expect(answer.body.message).toContain("must be provided at the top level");
  expect(
    await query(
      "select 1 from public.content_entities_relationships where target_id = $1",
      [pdfId],
    ),
  ).toEqual([]);
});

it("saves a note on an own item, a public page and a public note", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const targets = {
    "own item": await addItem(user, "pdf", { title: "Own" }),
    "public page": await addItem(null, "web", { title: "Public" }),
    "public note": await addItem(owner, "annotation", { text: "An idea" }),
  };
  await acceptSaves(async () => {
    for (const [name, targetId] of Object.entries(targets)) {
      const save = note(targetId);
      const saved = await user.call("save-content-entity", save);
      expect(saved.status, `${name}: ${JSON.stringify(saved.body)}`).toBe(200);
      expect(await linksOf(save.data.id), name).toContain(targetId);

      const created = await user.act("notes.create", {
        contentId: targetId,
        textRange: { quote: "A passage" },
        text: "A thought",
      });
      expect(created.status, `${name}: ${JSON.stringify(created.body)}`).toBe(
        200,
      );
    }

    const contained = note(targets["own item"]).data;
    const outer = note(targets["own item"], {
      unsavedReferences: [
        { clientReferenceId: randomUUID(), entity: contained },
      ],
    });
    const saved = await user.call("save-content-entity", outer);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(await linksOf(contained.id)).toContain(targets["own item"]);
  });
});

it("saves notes on a shared page and on its highlights, and an edit after the share ended", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const pageId = await addItem(owner, "pdf", { title: "Shared" });
  const highlights = {
    open: await addItem(owner, "selector", highlight(pageId)),
    hidden: await addItem(owner, "selector", highlight(pageId)),
  };
  for (const id of Object.values(highlights))
    await link(id, pageId, "selector");
  const privateNoteId = await addItem(owner, "annotation", {
    text: "A secret",
    private: true,
  });
  await link(privateNoteId, highlights.hidden, "reference");
  const save = (body: object) => user.call("save-content-entity", body);

  expect(await save(note(highlights.open))).toEqual(REFUSAL);
  await grant(await sharePage(owner, pageId), user, "writer");

  const onPage = note(pageId);
  await acceptSaves(async () => {
    for (const body of [
      onPage,
      note(highlights.open),
      { data: highlight(pageId, { selector_type: "text_selector" }) },
    ]) {
      const saved = await save(body);
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    }
  });
  expect(await save(note(highlights.hidden))).toEqual(REFUSAL);

  await query(
    "update public.shared_resource_grants set revoked_at = now() where grantee_user_id = $1",
    [user.id],
  );
  // The own library also gives access, and no note is in it.
  await query(
    "delete from public.user_content_entities where user_id = $1 and content_id = $2",
    [user.id, pageId],
  );
  expect((await save(onPage)).status).toBe(200);
  expect(await save(note(pageId))).toEqual(REFUSAL);
});

it("saves a note on a page that a link lets everybody write on", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const pageId = await addItem(owner, "pdf", { title: "Shared" });
  const sharedResourceId = await sharePage(owner, pageId);
  const clientReferenceId = randomUUID();
  const save = note(pageId, {
    sharedResourceId,
    relatedContentIds: [pageId, clientReferenceId],
    unsavedReferences: [
      {
        clientReferenceId,
        entity: highlight(pageId, { selector_type: "text_selector" }),
      },
    ],
  });

  await acceptSaves(async () => {
    const saved = await user.call("save-content-entity", save);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  });
  const links = await linksOf(save.data.id);
  expect(links).toContain(pageId);
  // The note also links to the search text that the server makes from it.
  expect(await Promise.all(links.map(linksOf))).toContainEqual([pageId]);
});

it("leaves the tag of another account alone and says that it is not found", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const tagId = await addTag(owner);
  const readTag = () =>
    query("select * from public.user_tags where id = $1", [tagId]);
  const before = await readTag();

  const created = await user.act("tags.create", { id: tagId, name: "Taken" });
  expect(created.status).toBe(200);
  expect(created.body.output).not.toEqual({ id: tagId });
  for (const id of [tagId, randomUUID(), "no-id"]) {
    expect(await user.act("tags.update", { tagId: id, name: "Taken" })).toEqual(
      TAG_NOT_FOUND,
    );
    expect(await user.act("tags.delete", { tagId: id })).toEqual(TAG_NOT_FOUND);
  }
  expect(await readTag()).toEqual(before);

  const renamed = await owner.act("tags.update", { tagId, name: "Later" });
  expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
  expect(await readTag()).toMatchObject([{ name: "Later" }]);
  expect((await owner.act("tags.delete", { tagId })).status).toBe(200);
  expect(await readTag()).toEqual([]);
});
