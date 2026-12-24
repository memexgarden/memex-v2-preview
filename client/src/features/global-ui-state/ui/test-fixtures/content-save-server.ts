import { onTestFinished, vi } from "vitest";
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
type CloudInput = Record<string, unknown>;
type CloudCall = (
  name: string,
  input: CloudInput,
  options?: { accessToken?: string; signal?: AbortSignal },
) => Promise<unknown>;
type Stage = "request" | "answer";

/** The account that the server finds for the token of a request. */
export function accountOf(accessToken?: string): string {
  if (!accessToken) throw new Error("The request has no account");
  const claims = Buffer.from(accessToken.split(".")[1], "base64url");
  return JSON.parse(claims.toString()).sub;
}

/**
 * A double of the save functions that stores each item in the real database. As
 * on the server, the token of the request decides the account. A request
 * without a token gets the one of the session that is active when it is sent.
 * `readSource` gives what the server reads from the site of the content. Only
 * the answer has it, because the server keeps long texts outside the database.
 */
export function serveContentSaves(
  { cloud, sql, services }: Pick<SharedReadApp, "cloud" | "sql" | "services">,
  readSource?: () => { id?: string },
) {
  const calls: string[] = [];
  const holds: {
    stage: Stage;
    name: string;
    index: number;
    run: (input: CloudInput) => Promise<void>;
  }[] = [];

  const store = async (userId: string, item: SaveItem) => {
    for (const { clientReferenceId, entity } of item.unsavedReferences ?? [])
      await store(userId, {
        data: { id: clientReferenceId, ...entity },
        skipUserLibrary: true,
      });
    const source = readSource?.();
    const id = item.data.id ?? source?.id ?? crypto.randomUUID();
    // A link that only has an address is a web page.
    const data = { type: "web", ...item.data, id };
    const isOwned = data.type === "annotation" || data.type === "selector";
    // The tests of a file share one database, so the content can exist.
    await sql.query(
      "insert into public.content_entities(id,user_id,type,external_id,metadata) values ($1,$2,$3,$4,$5) on conflict do nothing",
      [
        id,
        isOwned ? userId : null,
        data.type,
        data.external_id ?? null,
        JSON.stringify(data),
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

  const answerOther = cloud.call as CloudCall;
  const callFunction: CloudCall = async (name, input, options) => {
    calls.push(name);
    const index = calls.filter((call) => call === name).length;
    const wait = (stage: Stage) =>
      holds
        .find(
          (hold) =>
            hold.stage === stage && hold.name === name && hold.index === index,
        )
        ?.run(input);
    const accessToken =
      options?.accessToken ??
      (await services.auth.getCurrentSession())?.accessToken;
    await wait("request");
    options?.signal?.throwIfAborted();
    // The server keeps an image as a file. Here its row has the whole request.
    const saveInput =
      name === "upload-image" ? { data: { ...input, type: "image" } } : input;
    const answer =
      name === "save-content-entity" || name === "upload-image"
        ? await save(saveInput as SaveInput, accessToken)
        : await answerOther(name, input, { ...options, accessToken });
    await wait("answer");
    return answer;
  };
  vi.spyOn(cloud, "callFunction").mockImplementation(callFunction as never);
  vi.spyOn(cloud, "call").mockImplementation(callFunction as never);

  const hold = (stage: Stage, name: string, index: number) => {
    const reached = Promise.withResolvers<CloudInput>();
    const release = Promise.withResolvers<void>();
    onTestFinished(() => release.resolve());
    holds.push({
      stage,
      name,
      index,
      run: (input) => {
        reached.resolve(input);
        return release.promise;
      },
    });
    return {
      reached: reached.promise,
      release: release.resolve,
      fail: release.reject,
    };
  };
  /** The content that the database has for the account. */
  const saved = async (userId: string) => {
    const { rows } = await sql.query<{
      entryId: string;
      id: string;
      type: string;
      metadata: Record<string, unknown>;
    }>(
      'select u.id as "entryId", c.id, c.type, c.metadata from public.user_content_entities u join public.content_entities c on c.id = u.content_id where u.user_id = $1 order by c.type::text',
      [userId],
    );
    return rows;
  };

  return {
    calls,
    /** Holds a request before the server handles it. */
    holdRequest: (name: string, index = 1) => hold("request", name, index),
    /** Holds the answer of a request that the server has already handled. */
    holdAnswer: (name: string, index = 1) => hold("answer", name, index),
    saved,
    savedTypes: async (userId: string) =>
      (await saved(userId)).map(({ type }) => type),
  };
}
