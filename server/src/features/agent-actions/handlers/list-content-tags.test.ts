import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it, onTestFinished } from "vitest";
import { createAiPromptRulesKit } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createTestBackend } from "../../core/tests/api";
import { tiptapHtmlDocument } from "../../memex-v1-migration/utils/annotation-content";

// A real paper. The recording names its source file.
const { expected } = JSON.parse(
  readFileSync(
    new URL(
      "../../page-interactions/testing/pdf-fixtures/2406.00693v2/recording.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const paper: { title: string; abstract: string; authors: string[] } =
  expected.contentEntities[0].metadata;

it("lists the tags of a saved item, not those of its notes", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const { createTag } = createAiPromptRulesKit(backend);
  const [author] = paper.authors;
  const [topic] = paper.title.split(" ");

  const store = async (type: string, metadata: object, tag: string) => {
    const id = randomUUID();
    const tagId = await createTag(user, tag);
    await backend.db.query(
      `insert into public.content_entities (id, type, external_id, user_id, metadata)
       values ($1::uuid, $2, $1::text, $3, $4)`,
      [id, type, user.id, metadata],
    );
    await backend.db.query(
      `insert into public.user_content_entities (user_id, content_id, content_type)
       values ($1, $2, $3)`,
      [user.id, id, type],
    );
    await backend.db.query(
      `insert into public.user_content_entity_tags (user_id, content_entity_id, tag_id)
       values ($1, $2, $3)`,
      [user.id, id, tagId],
    );
    return { id, tagId };
  };
  const page = await store("web", { title: paper.title }, author);
  const note = await store(
    "annotation",
    { content: tiptapHtmlDocument(`<p>${paper.abstract}</p>`) },
    topic,
  );
  await backend.db.query(
    `insert into public.content_entities_relationships
       (source_id, target_id, relationship_type) values ($1, $2, 'reference')`,
    [note.id, page.id],
  );

  const { status, body } = await backend.callFunction("execute-action", {
    as: user,
    body: {
      actionId: "library.list_content_tags",
      input: { contentId: page.id },
    },
  });

  expect(status).toBe(200);
  expect(body).toMatchObject({
    status: "completed",
    output: { tags: [{ id: page.tagId, name: author }] },
  });
});
