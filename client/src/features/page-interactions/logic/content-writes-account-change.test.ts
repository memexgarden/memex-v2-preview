import { expect, it } from "vitest";
import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  seedOwnNote,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

runOnTestServer();

/**
 * A page, a note and a highlight of the first account. The second account has
 * them in its library too, as when it saved what the first one shared.
 */
async function setup() {
  const app = await setupSharedReadApp();
  const { sql, first, second } = app;
  const { note, page } = await seedOwnNote(app);
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.content_entities(user_id,type,metadata,external_id) values ($1,'selector',$2,null),($1,'web','{}',$3) returning id",
    [
      first.user.id,
      JSON.stringify({ selector_type: "text", quote: "Memex" }),
      crypto.randomUUID(),
    ],
  );
  const [highlight, unsavedPage] = rows.map(({ id }) => id);
  await sql.query(
    "insert into public.user_content_entities(user_id,content_id) values ($1,$3),($2,$3),($2,$4),($2,$5)",
    [first.user.id, second.user.id, highlight, note, page],
  );
  const readLibraries = async () => {
    const library = await sql.query(
      "select u.user_id, u.content_id, u.highlight_color, c.metadata from public.user_content_entities u join public.content_entities c on c.id = u.content_id where u.user_id in ($1,$2) order by u.user_id, u.content_id",
      [first.user.id, second.user.id],
    );
    return library.rows;
  };
  const server = watchCloudCalls(app);
  return {
    ...app,
    ...server,
    note,
    page,
    highlight,
    unsavedPage,
    readLibraries,
  };
}

type TestApp = Awaited<ReturnType<typeof setup>>;

const WRITES: [
  string,
  (app: TestApp, expectedUserId?: string) => Promise<unknown>,
][] = [
  [
    "the delete of a page",
    ({ modules, page }, expectedUserId) =>
      modules.pageInteractions.deletePage({ pageId: page, expectedUserId }),
  ],
  [
    "the delete of a note",
    ({ modules, note }, expectedUserId) =>
      modules.pageInteractions.deleteAnnotation({
        annotationContentId: note,
        expectedUserId,
      }),
  ],
  [
    "the delete of a highlight",
    ({ modules, highlight }, expectedUserId) =>
      modules.pageInteractions.deleteSelector({
        selectorContentId: highlight,
        expectedUserId,
      }),
  ],
  [
    "the privacy of a note",
    ({ modules, note }, expectedUserId) =>
      modules.pageInteractions.setAnnotationPrivate({
        annotationId: note,
        isPrivate: true,
        expectedUserId,
      }),
  ],
  [
    "the save of a found page",
    ({ modules, unsavedPage }, expectedUserId) =>
      modules.pageInteractions.saveContentEntityToUserLibrary({
        contentId: unsavedPage,
        expectedUserId,
      }),
  ],
  [
    "the color of a highlight",
    ({ modules, highlight }, expectedUserId) =>
      modules.pageInteractions.updateSelector({
        selector: {
          id: highlight,
          type: "selector",
          selector_type: "text",
          quote: "Memex",
          color: 2,
        } as unknown as SelectorEntity,
        expectedUserId,
      }),
  ],
  [
    "the upload of a PDF",
    ({ modules }, expectedUserId) =>
      modules.pageInteractions.uploadPdfSourceForIngestion({
        bytes: new Uint8Array([1]),
        expectedUserId,
      }),
  ],
];

it.each(WRITES)(
  "refuses %s for an account that the page does not know yet",
  async (_name, write) => {
    const app = await setup();
    const before = await app.readLibraries();
    await app.switchTo(app.second);

    const writing = write(app, app.first.user.id);
    await Promise.allSettled([writing]);

    expect(await app.readLibraries()).toEqual(before);
    expect(app.calls).toEqual([]);
    await expect(writing).rejects.toThrow("Your account changed.");
  },
  30_000,
);

it.each(WRITES.filter(([name]) => name !== "the color of a highlight"))(
  "does not send %s for an account that signs in before the request",
  async (_name, write) => {
    const app = await setup();
    const before = await app.readLibraries();
    const { auth } = app.services;
    const { getCurrentUser } = auth;
    auth.getCurrentUser = async () => {
      auth.getCurrentUser = getCurrentUser;
      const user = await getCurrentUser();
      await app.switchTo(app.second);
      return user;
    };

    const writing = write(app);
    await Promise.allSettled([writing]);

    expect(await app.readLibraries()).toEqual(before);
    expect(app.calls).toEqual([]);
    await expect(writing).rejects.toThrow("Your account changed.");
  },
  30_000,
);

it.each(WRITES.slice(0, 6))(
  "stores %s in the account that made it",
  async (_name, write) => {
    const app = await setup();
    const libraryOfSecond = (rows: unknown[]) =>
      (rows as { user_id: string; content_id: string }[])
        .filter(({ user_id }) => user_id === app.second.user.id)
        .map(({ content_id }) => content_id);
    const before = await app.readLibraries();

    await write(app, app.first.user.id);

    const after = await app.readLibraries();
    expect(after).not.toEqual(before);
    expect(libraryOfSecond(before)).toEqual(
      expect.arrayContaining(libraryOfSecond(after)),
    );
  },
  30_000,
);
