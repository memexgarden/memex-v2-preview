import type { UploadImageInput } from "@app/common/features/images/types";
import {
  watchCloudCalls,
  type CloudCall,
  type CloudInput,
} from "./cloud-call-watch";
import type { setupSharedReadApp } from "./shared-read-app";

type SharedReadApp = Awaited<ReturnType<typeof setupSharedReadApp>>;
type SavedData = Record<string, unknown> & {
  id?: string;
  type?: string;
  external_id?: string;
};
type SaveItem = {
  data: SavedData;
  tag_ids?: string[];
  unsavedReferences?: { clientReferenceId: string; entity: SavedData }[];
  skipUserLibrary?: boolean;
};
type SaveInput = SaveItem | { items: SaveItem[] };
/** The server keeps these long texts of a page outside the database. */
const TEXTS_OUTSIDE_DATABASE = new Set(["html", "full_html", "full_text"]);

/** The account that the server finds for the token of a request. */
export function accountOf(accessToken?: string): string {
  if (!accessToken) throw new Error("The request has no account");
  const claims = Buffer.from(accessToken.split(".")[1], "base64url");
  return JSON.parse(claims.toString()).sub;
}

/**
 * Do not use this double in a new test: a test file that calls
 * `runOnTestServer` saves with the real server and watches it with
 * `watchCloudCalls`.
 *
 * A double of the save functions that stores each item in the real database. As
 * on the server, the token of the request decides the account. A request
 * without a token gets the one of the session that is active when it is sent.
 * `readSource` gives what the server reads from the site of the content. Only
 * the answer has it, because the server keeps long texts outside the database.
 */
export function serveContentSaves(
  { cloud, sql, services }: Pick<SharedReadApp, "cloud" | "sql" | "services">,
  readSource?: () => { id?: string; type?: string },
) {
  const files = new Map<string, { bytes: string; mimeType: string }>();
  const store = async (userId: string, item: SaveItem) => {
    for (const { clientReferenceId, entity } of item.unsavedReferences ?? [])
      await store(userId, {
        data: { id: clientReferenceId, ...entity },
        skipUserLibrary: true,
      });
    const source = readSource?.();
    const id = item.data.id ?? source?.id ?? crypto.randomUUID();
    // A link that only has an address is a web page.
    const data = { type: source?.type ?? "web", ...item.data, id };
    const isOwned = data.type === "annotation" || data.type === "selector";
    // The tests of a file share one database, so the content can exist.
    await sql.query(
      "insert into public.content_entities(id,user_id,type,external_id,metadata) values ($1,$2,$3,$4,$5) on conflict do nothing",
      [
        id,
        isOwned ? userId : null,
        data.type,
        data.external_id ?? null,
        JSON.stringify(data, (key, value) =>
          TEXTS_OUTSIDE_DATABASE.has(key) ? undefined : value,
        ),
      ],
    );
    const saved = {
      ...source,
      ...data,
      contentEntityId: id,
      created_at: 1,
      updated_at: 1,
    };
    if (item.skipUserLibrary) return saved;
    const { rows } = await sql.query<{ id: string }>(
      "insert into public.user_content_entities(user_id,content_id) values ($1,$2) returning id",
      [userId, id],
    );
    for (const tagId of item.tag_ids ?? [])
      await sql.query(
        "insert into public.user_content_entity_tags(user_library_id,tag_id,user_id,content_entity_id) values ($1,$2,$3,$4)",
        [rows[0].id, tagId, userId, id],
      );
    return saved;
  };
  const save = async (input: SaveInput, accessToken?: string) => {
    const owner = accountOf(accessToken);
    if ("data" in input) {
      const entity = await store(owner, input);
      return { entity, entities: [entity], isNew: true };
    }
    const results: unknown[] = [];
    for (const item of input.items)
      results.push({ ok: true, isNew: true, entity: await store(owner, item) });
    return { results };
  };

  /** As on the server, some uploads only store the file. */
  const uploadImage = async (
    { bytesBase64, ...input }: UploadImageInput,
    accessToken?: string,
  ) => {
    files.set(`images/${accountOf(accessToken)}/${input.id}`, {
      bytes: bytesBase64,
      mimeType: input.mimeType,
    });
    return input.skipContentEntitySave
      ? { entity: { id: input.id, contentEntityId: input.id, type: "image" } }
      : save({ data: { ...input, type: "image" } }, accessToken);
  };

  const answerOther = cloud.call as CloudCall;
  cloud.call = (async (
    name: string,
    input: CloudInput,
    options?: { accessToken?: string },
  ) =>
    name === "save-content-entity"
      ? save(input as SaveInput, options?.accessToken)
      : name === "upload-image"
        ? uploadImage(
            input as CloudInput & UploadImageInput,
            options?.accessToken,
          )
        : answerOther(name, input, options)) as never;

  return {
    ...watchCloudCalls({ cloud, sql, services }),
    /** The object storage of the server, which is outside the database. */
    files,
  };
}
