import { expect, it, onTestFinished, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { ContentViewerPageLogic } from "./content-viewer-page-logic";
import type { ContentViewerPageInputs } from "./page-model";
import { createTestContentViewerInputs } from "./test-content-viewer-page";

/**
 * The reader in the real app with its background and database. Only the cloud
 * function that saves an item is a double. As on the server, the token of the
 * request decides which account gets the item.
 */
async function setup(options?: { signedOut?: boolean }) {
  const app = await setupSharedReadApp(options);
  const { cloud, globalLogic, sql } = app;
  const saves = holdCloudCalls<{ data: Partial<ContentEntity> }>(
    cloud,
    "save-content-entity",
  );
  const requests = vi.spyOn(cloud, "callFunction");
  const routes: string[] = [];
  const open = async (inputs: Partial<ContentViewerPageInputs>) => {
    const logic = new ContentViewerPageLogic({
      initialInputs: {
        ...createTestContentViewerInputs(inputs).initialInputs,
        setSearchParams: (params) => void routes.push(params.toString()),
        context: {
          globalLogic,
          events: globalLogic.events,
          bgModules: app.bgModules,
          services: app.uiServices,
          // Only a PDF reads the storage of the reader.
          storage: {},
        } as unknown as ContentViewerPageInputs["context"],
      },
    });
    await logic.initialize();
    onTestFinished(() => logic.cleanup());
    return logic;
  };
  const answerSave = async (index = 0) => {
    const { input, reply } = await saves.next(index);
    const token = requests.mock.calls.filter(
      ([name]) => String(name) === "save-content-entity",
    )[index][2]?.accessToken;
    const owner = [app.first, app.second].find(
      (session) => session.access_token === token,
    )!.user.id;
    const id: string = crypto.randomUUID();
    const { url } = input.data;
    await sql.query(
      "insert into public.content_entities (id, type, external_id, metadata) values ($1::uuid, 'web', $1::uuid::text, jsonb_build_object('url', $2::text))",
      [id, url],
    );
    await sql.query(
      "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, 'web')",
      [owner, id],
    );
    const entity = {
      type: "web",
      created_at: 1,
      updated_at: 1,
      ...input.data,
      id,
    };
    reply.resolve({ entity, entities: [entity], isNew: true });
    return id;
  };
  return {
    ...app,
    saves,
    routes,
    open,
    answerSave,
    signInOtherAccount: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
    ownersOf: async (url: string) => {
      const { rows } = await sql.query<{ user_id: string }>(
        "select u.user_id from public.user_content_entities u join public.content_entities c on c.id = u.content_id where c.metadata->>'url' = $1 order by u.created_at",
        [url],
      );
      return rows.map((row) => row.user_id);
    },
  };
}

const newUrl = () => `https://example.com/${crypto.randomUUID()}`;
const newChatUrl = () => `https://chatgpt.com/share/${crypto.randomUUID()}`;
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

it("keeps a document that was saved for the previous account out of the next one", async () => {
  const app = await setup();
  const url = newUrl();
  const reader = await app.open({ url });
  await app.saves.next();
  await app.signInOtherAccount();

  const savedId = await app.answerSave();

  await settle();
  expect(await app.ownersOf(url)).toEqual([app.firstUser.id]);
  expect(app.globalLogic.state.contentEntities[savedId]).toBeUndefined();
  expect(reader.state.resolution?.resolvedDocument.entity.id).not.toBe(savedId);
  expect(app.routes).toEqual([]);

  // The next account can save the same document.
  const { resolution } = reader.state;
  reader.setResolution(null);
  reader.setResolution(resolution);
  await app.answerSave(1);
  expect(await app.ownersOf(url)).toEqual([
    app.firstUser.id,
    app.secondUser.id,
  ]);
}, 30_000);

it("shows the saved document when the user loads during the save", async () => {
  const app = await setup({ signedOut: true });
  const url = newUrl();
  const reader = await app.open({ url });
  await app.saves.next();
  app.globalLogic.acceptAuthenticatedUser(app.firstUser);

  const savedId = await app.answerSave();

  await vi.waitFor(() =>
    expect(reader.state.resolution?.resolvedDocument.entity.id).toBe(savedId),
  );
  expect(await app.ownersOf(url)).toEqual([app.firstUser.id]);
}, 30_000);

it("does not show a chat link that was saved for the previous account", async () => {
  const app = await setup();
  const url = newChatUrl();
  const reader = await app.open({ url });
  await app.saves.next();
  await app.signInOtherAccount();

  const savedId = await app.answerSave();

  await vi.waitFor(() => expect(reader.state.loadState).toBe("error"));
  expect(await app.ownersOf(url)).toEqual([app.firstUser.id]);
  expect(app.globalLogic.state.contentEntities[savedId]).toBeUndefined();
}, 30_000);

it("does not save a chat link for the account that signed in during the load", async () => {
  const app = await setup();
  const lookups = holdCloudCalls(app.cloud, "get-content-entities");
  const url = newChatUrl();
  const opening = app.open({ contentId: crypto.randomUUID(), url });
  const { reply } = await lookups.next();
  await app.signInOtherAccount();

  reply.resolve([]);

  const reader = await opening;
  await vi.waitFor(() => expect(reader.state.loadState).toBe("error"));
  expect(app.saves.calls).toEqual([]);
  expect(await app.ownersOf(url)).toEqual([]);
}, 30_000);
