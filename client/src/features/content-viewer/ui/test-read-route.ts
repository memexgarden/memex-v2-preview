import { onTestFinished } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  answerOutside,
  holdCloudCalls,
  seedOwnNote,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { importUrlToLibrary } from "../utils/import-url-to-library";
import { ReadRouteLogic } from "./read-route-logic";

type CloudCall = (
  name: string,
  input: object,
  options?: { signal?: AbortSignal },
) => Promise<unknown>;
type Inputs = ConstructorParameters<typeof ReadRouteLogic>[0]["initialInputs"];
/** The table that both library entry lookups read. */
export const OWN_ENTRY = "user_content_entities";
export const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** The reader route of a signed-in user with the real background, server and database. */
export async function setupReaderRoute(
  /** What `useLogic` does after a render with new inputs. */
  giveInputs: (logic: ReadRouteLogic, inputs: Inputs) => void,
  waitForImporter: () => Promise<void> = async () => undefined,
) {
  const app = await setupSharedReadApp();
  app.answerOnServer("get-content-entities");
  app.answerOnServer("get-referenced-content-for-content-id");
  const { page, note } = await seedOwnNote(app);
  const findEntry = async (userId: string, contentId = page) => {
    const { rows } = await app.sql.query<{ id: string }>(
      "select id from public.user_content_entities where user_id = $1 and content_id = $2",
      [userId, contentId],
    );
    return rows[0].id;
  };
  const entryId = await findEntry(app.firstUser.id);
  const shared = holdCloudCalls(app.cloud, "get-shared-resource");
  const itemReads: { contentIds: string[]; signal?: AbortSignal }[] = [];
  const heldItemReads: PromiseWithResolvers<void>[] = [];
  let itemReadsFail = false;
  const opened: string[] = [];
  const watch = watchCloudCalls(app);
  const saves = watch.holdEach("save-content-entity");
  const watched = app.cloud.callFunction as CloudCall;
  app.cloud.callFunction = (async (name, input, options) => {
    if (name !== "get-content-entities") return watched(name, input, options);
    itemReads.push({ ...(input as { contentIds: string[] }), ...options });
    if (itemReadsFail) throw new TypeError("Failed to fetch");
    await heldItemReads.shift()?.promise;
    return watched(name, input, options);
  }) as CloudCall as never;
  const finishSave = async (index: number) =>
    (await saves.next(index)).release();
  /** Each read of an item fails until the returned function runs. */
  const failItemReads = () => {
    itemReadsFail = true;
    return () => {
      itemReadsFail = false;
    };
  };
  const holdItemRead = () => {
    const held = Promise.withResolvers<void>();
    heldItemReads.push(held);
    onTestFinished(() => held.resolve());
    return { release: held.resolve, fail: held.reject };
  };
  const saveItem = (contentId: string, userId = app.firstUser.id) =>
    app.sql.query(
      "insert into public.user_content_entities(user_id,content_id) values ($1,$2)",
      [userId, contentId],
    );
  const addItem = async ({
    type,
    metadata = {},
    references = [],
    shared: isShared = false,
    inLibrary = true,
    owner = app.firstUser.id,
  }: {
    type: string;
    metadata?: object;
    references?: string[];
    /** The content belongs to no account, as videos and PDFs do. */
    shared?: boolean;
    inLibrary?: boolean;
    owner?: string;
  }) => {
    const { rows } = await app.sql.query<{ id: string }>(
      "insert into public.content_entities(user_id,type,metadata,external_id) values ($1,$2,$3,$4) returning id",
      [
        isShared ? null : owner,
        type,
        JSON.stringify(metadata),
        type === "annotation" ? null : crypto.randomUUID(),
      ],
    );
    const { id } = rows[0];
    for (const target of references) {
      await app.sql.query(
        "insert into public.content_entities_relationships(source_id,target_id) values ($1,$2)",
        [id, target],
      );
    }
    if (inLibrary) await saveItem(id, owner);
    return id;
  };
  /** The second account shares an item with the first one or by link. */
  const shareItem = async (
    id: string,
    access: "granted" | "public_link" = "granted",
  ) => {
    const token = access === "public_link" ? crypto.randomUUID() : undefined;
    const { rows } = await app.sql.query<{ id: string }>(
      "insert into public.shared_resources(owner_user_id,resource_type,resource_id,access_mode,public_token,public_token_hash) values ($1,'library_entry',$2,$3::public.shared_resource_access_mode,$4::text,encode(sha256(convert_to($4::text,'UTF8')),'hex')) returning id",
      [app.secondUser.id, id, access, token ?? null],
    );
    if (access === "granted") {
      await app.sql.query(
        "insert into public.shared_resource_grants(shared_resource_id,grantee_user_id,role) values ($1,$2,'writer')",
        [rows[0].id, app.firstUser.id],
      );
    }
    return { sharedResourceId: rows[0].id, token };
  };
  /** Puts a page at a new address that the server can read. */
  const publishPage = async () => {
    const targetUrl = `https://example.com/${crypto.randomUUID()}`;
    await answerOutside({
      address: targetUrl,
      body: "<html><head><title>Memex</title></head><body><main><p>As we may think</p></main></body></html>",
    });
    return { targetKind: "externalUrl" as const, targetUrl };
  };
  const findSavedEntry = async (userId: string, url: string) => {
    const { rows } = await app.sql.query<{ id: string }>(
      "select u.id from public.user_content_entities u join public.content_entities c on c.id = u.content_id where u.user_id = $1 and c.metadata->>'url' = $2",
      [userId, url],
    );
    return rows[0]?.id;
  };
  const inputs: Inputs = {
    targetKind: "content",
    targetContentId: entryId,
    targetUrl: undefined,
    targetMode: "notes",
    targetInviteToken: undefined,
    targetSharedResourceId: undefined,
    pageInteractions: app.bgModules.pageInteractions,
    search: app.bgModules.search,
    currentUserId: app.firstUser.id,
    locationSearch: "",
    navigate: (to: unknown) => void opened.push(String(to)),
  };
  const open = async (target: Partial<Inputs> = {}) => {
    const { logic } = await setupLogicTest(
      {},
      () =>
        new ReadRouteLogic({
          errorHandling: app.bgModules.errorHandling,
          hostQueryParams: [],
          loadImportUrlToLibrary: async () => {
            await waitForImporter();
            return { importUrlToLibrary };
          },
          initialInputs: { ...inputs, ...target },
        }),
    );
    return {
      logic,
      change: (next: Partial<Inputs>) =>
        giveInputs(logic, { ...inputs, ...next }),
    };
  };
  return {
    ...app,
    page,
    note,
    entryId,
    findEntry,
    addItem,
    saveItem,
    shareItem,
    itemReads,
    holdItemRead,
    failItemReads,
    findSavedEntry,
    publishPage,
    shared,
    opened,
    watch,
    saves,
    finishSave,
    open,
  };
}
