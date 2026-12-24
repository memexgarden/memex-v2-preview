import { onTestFinished, vi } from "vitest";
import { detectContentType } from "@app/common/features/core/utils/content/content-entity-utils";
import type { setupSharedReadApp } from "./shared-read-app";

type SharedReadApp = Awaited<ReturnType<typeof setupSharedReadApp>>;
type SavedData = Record<string, unknown> & {
  id?: string;
  type?: string;
  url?: string;
  external_id?: string;
};
type SaveInput =
  | { data: SavedData; responseMode?: "receipt" }
  | { items: { data: SavedData }[] }
  | { action: string; processingRequestId: string };
type CloudCall = (
  name: string,
  input: unknown,
  options?: { accessToken?: string },
) => Promise<unknown>;

/**
 * A double of the save function that stores each item in the real database. As
 * on the server, the token of the request decides the account. A request
 * without a token gets the session that is active when it is sent.
 */
export function serveContentSaves({
  cloud,
  sql,
  services,
  first,
  second,
}: Pick<SharedReadApp, "cloud" | "sql" | "services" | "first" | "second">) {
  const calls: string[] = [];
  const holds: { name: string; index: number; run: () => Promise<void> }[] = [];

  const store = async (userId: string, data: SavedData) => {
    const id = data.id ?? crypto.randomUUID();
    const type = data.type ?? detectContentType(data.url ?? "");
    const isOwned = type === "annotation" || type === "selector";
    // The tests of a file share one database, so the content can exist.
    await sql.query(
      "insert into public.content_entities(id,user_id,type,external_id,metadata) values ($1,$2,$3,$4,$5) on conflict do nothing",
      [
        id,
        isOwned ? userId : null,
        type,
        data.external_id ?? null,
        JSON.stringify({ title: data.title, url: data.url }),
      ],
    );
    await sql.query(
      "insert into public.user_content_entities(user_id,content_id) values ($1,$2)",
      [userId, id],
    );
    return { ...data, type, id, created_at: 1, updated_at: 1 };
  };
  const save = async (
    input: SaveInput,
    accessToken?: string,
  ): Promise<unknown> => {
    const owner = accessToken
      ? [first, second].find((one) => one.access_token === accessToken)?.user.id
      : (await services.auth.getCurrentUser())?.uid;
    if (!owner) throw new Error("The save request has no known account");
    if ("action" in input) {
      const { rows } = await sql.query<{ original_payload: SaveInput }>(
        "select original_payload from public.content_processing_requests where id = $1 and user_id = $2",
        [input.processingRequestId, owner],
      );
      if (!rows[0])
        throw new Error("Failed save request is no longer retryable");
      return save(rows[0].original_payload, accessToken);
    }
    if ("data" in input) {
      const entity = await store(owner, input.data);
      return input.responseMode === "receipt"
        ? { ok: true, processingRequestId: crypto.randomUUID() }
        : { entity, entities: [entity], isNew: true };
    }
    const results: unknown[] = [];
    for (const { data } of input.items)
      results.push({ ok: true, isNew: true, entity: await store(owner, data) });
    return { results };
  };

  const answerOther = cloud.callFunction.bind(cloud) as CloudCall;
  const callFunction: CloudCall = async (name, input, options) => {
    calls.push(name);
    const index = calls.filter((call) => call === name).length;
    const answer =
      name === "save-content-entity"
        ? await save(input as SaveInput, options?.accessToken)
        : await answerOther(name, input, options);
    await holds
      .find((hold) => hold.name === name && hold.index === index)
      ?.run();
    return answer;
  };
  vi.spyOn(cloud, "callFunction").mockImplementation(callFunction as never);

  return {
    calls,
    /** Holds the answer of a request that the server has already handled. */
    holdAnswer: (name: string, index = 1) => {
      const reached = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      onTestFinished(() => release.resolve());
      holds.push({
        name,
        index,
        run: () => {
          reached.resolve();
          return release.promise;
        },
      });
      return { reached: reached.promise, release: release.resolve };
    },
    /** The types of the content that the database has for the account. */
    savedTypes: async (userId: string) => {
      const { rows } = await sql.query<{ type: string }>(
        "select c.type from public.user_content_entities u join public.content_entities c on c.id = u.content_id where u.user_id = $1 order by c.type::text",
        [userId],
      );
      return rows.map(({ type }) => type);
    },
  };
}
