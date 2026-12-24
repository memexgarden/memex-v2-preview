import { expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "~/features/auto-tagging/testing/test-ai-prompt-rules";
import { runFunctionHandler } from "~/features/core/handlers/handler-effect";
import { setupDatabaseDeps } from "~/features/core/live/setup-deps";
import { createTestBackend } from "~/features/core/tests/api";
import { createTestTag } from "~/features/core/tests/test-app-paths";
import { createTestBackendServices } from "~/features/core/tests/test-services";
import {
  executeAction,
  executeActionOptions,
} from "../handlers/execute-action";

const WRITE_REFUSED = "The database refused the write";

/** An account with the folders "From" and "To" under its root. "From" lists one tag. */
async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser();
  const { db } = backend;
  const tagName = `Tag ${crypto.randomUUID()}`;
  const tagId = await createTestTag(user, tagName);

  const { rows: roots } = await db.query<{ id: string }>(
    "select id from public.user_folders where user_id = $1 and parent_id is null",
    [user.id],
  );
  const rootId = roots[0]!.id;
  const from = crypto.randomUUID();
  const to = crypto.randomUUID();
  await db.query(
    `insert into public.user_folders (id, user_id, name, parent_id, members)
     values ($1, $3, 'From', $4, $5), ($2, $3, 'To', $4, '[]')`,
    [
      from,
      to,
      user.id,
      rootId,
      JSON.stringify([{ id: tagId, type: "tag", position: 1000 }]),
    ],
  );
  await db.query("update public.user_folders set members = $2 where id = $1", [
    rootId,
    JSON.stringify([
      { id: from, type: "folder", position: 1000 },
      { id: to, type: "folder", position: 2000 },
    ]),
  ]);

  const moveTagTo = (folderName: string) =>
    runFunctionHandler({
      handler: executeAction,
      input: {
        actionId: "tags.ensure_in_folder",
        input: { tagName, folderName },
      },
      deps: {
        ...setupDatabaseDeps({ services: createTestBackendServices() }),
        request: new Request(backend.stack.apiUrl, { method: "POST" }),
        userId: user.id,
        getApiUrl: () => backend.stack.apiUrl,
      },
      options: executeActionOptions,
    });

  /** The names of the folders that list the tag. */
  const tagFolders = async () => {
    const { rows } = await db.query<{ name: string }>(
      `select name from public.user_folders
       where user_id = $1 and members @> jsonb_build_array(jsonb_build_object('id', $2::text))
       order by name`,
      [user.id, tagId],
    );
    return rows.map(({ name }) => name);
  };

  /** Stops the updates of one folder of this account until the returned call. */
  const stopFolderUpdates = async (
    folderName: "From" | "To" | "New",
    outcome: "refused" | "lost",
  ) => {
    const stop = `public.test_stop_folder_update_${crypto.randomUUID().replaceAll("-", "")}`;
    await db.query(`
      create function ${stop}() returns trigger language plpgsql as $$
        begin
          ${outcome === "refused" ? `raise exception '${WRITE_REFUSED}';` : "return null;"}
        end $$;
      create trigger test_stop_folder_update_${user.id.replaceAll("-", "")}
        before update on public.user_folders for each row
        when (old.user_id = '${user.id}' and old.name = '${folderName}')
        execute function ${stop}();
    `);
    const allow = () => db.query(`drop function if exists ${stop}() cascade`);
    onTestFinished(async () => {
      await allow();
    });
    return allow;
  };

  return {
    ids: { from, to, tag: tagId },
    moveTagTo,
    tagFolders,
    stopFolderUpdates,
  };
}

it("moves the tag and answers with the folders that it left", async () => {
  const { ids, moveTagTo, tagFolders } = await setup();

  const answer = await moveTagTo("To");

  expect(answer).toMatchObject({
    status: "completed",
    output: {
      outcome: "tag_moved_to_existing_folder",
      changed: true,
      tag: { id: ids.tag },
      folder: { id: ids.to, created: false },
      membership: {
        alreadyInTargetFolder: false,
        removedFromFolderIds: [ids.from],
      },
      verifiedPostcondition: { verified: true },
      steps: [
        "resolved_folder",
        "removed_tag_from_previous_folders",
        "attached_tag_to_folder",
        "verified_folder_membership",
      ],
    },
  });
  expect(await tagFolders()).toEqual(["To"]);
});

it.each([
  { target: "To", stopped: "To", outcome: "refused", left: ["From"] },
  { target: "To", stopped: "To", outcome: "lost", left: ["From"] },
  { target: "To", stopped: "From", outcome: "refused", left: ["From", "To"] },
  { target: "New", stopped: "New", outcome: "refused", left: ["From"] },
] as const)(
  "keeps the tag in a folder when the write to $stopped is $outcome, and a retry moves it to $target",
  async ({ target, stopped, outcome, left }) => {
    const { moveTagTo, tagFolders, stopFolderUpdates } = await setup();
    const allowFolderUpdates = await stopFolderUpdates(stopped, outcome);

    await expect(moveTagTo(target)).rejects.toMatchObject({
      message: expect.stringContaining(
        outcome === "refused" ? WRITE_REFUSED : "Failed to verify",
      ),
    });

    expect(await tagFolders()).toEqual(left);

    await allowFolderUpdates();
    await moveTagTo(target);

    expect(await tagFolders()).toEqual([target]);
  },
);
